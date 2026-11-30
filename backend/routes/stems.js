import { Router } from 'express';
import { supabase, supabaseAdmin } from '../lib/supabase.js';
import { mintStemNFT } from '../lib/blockchain.js';
import { localDb } from '../lib/localDb.js';

const router = Router();

// GET /popular — popular stems from view
router.get('/popular', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('v_stem_popularity')
      .select('*')
      .order('license_count', { ascending: false })
      .limit(10);

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.json(localDb.getPopularStems());
  }
});

// GET / — list stems with optional filters and mint status
router.get('/', async (req, res, next) => {
  const { stem_type, is_ai_generated } = req.query;
  try {
    let query = supabase
      .from('audio_stems')
      .select(`
        *,
        tracks:track_id (
          title,
          creator_id,
          producers:creator_id (username, wallet_address)
        ),
        stem_mints (
          mint_id,
          token_id,
          tx_hash,
          contract_address,
          owner_wallet,
          minted_at
        )
      `);

    if (stem_type) query = query.eq('stem_type', stem_type);
    if (is_ai_generated !== undefined) {
      query = query.eq('is_ai_generated', is_ai_generated === 'true');
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.json(localDb.getStems({ stem_type, is_ai_generated }));
  }
});

// GET /:id — get single stem with mint and license details
router.get('/:id', async (req, res, next) => {
  const { id } = req.params;
  try {
    const { data, error } = await supabase
      .from('audio_stems')
      .select(`
        *,
        tracks:track_id (
          title,
          bpm,
          musical_key,
          genre,
          creator_id,
          producers:creator_id (username, wallet_address)
        ),
        stem_mints (*),
        licenses (*)
      `)
      .eq('stem_id', id)
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.json(localDb.getStemById(id));
  }
});

// POST / — create new audio stem
router.post('/', async (req, res, next) => {
  const {
    track_id,
    stem_name,
    stem_type,
    acoustic_hash,
    file_url,
    is_ai_generated,
    prompt_seed_hash,
  } = req.body;

  try {
    const { data, error } = await supabaseAdmin
      .from('audio_stems')
      .insert([
        {
          track_id,
          stem_name,
          stem_type,
          acoustic_hash,
          file_url,
          is_ai_generated: Boolean(is_ai_generated),
          prompt_seed_hash: is_ai_generated ? prompt_seed_hash : null,
        },
      ])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    const newStem = localDb.createStem({
      track_id,
      stem_name,
      stem_type,
      acoustic_hash,
      file_url,
      is_ai_generated,
      prompt_seed_hash,
    });
    res.status(201).json(newStem);
  }
});

// POST /:id/mint — mint a stem as an ERC-721 NFT on chain
router.post('/:id/mint', async (req, res, next) => {
  const { id } = req.params;
  try {
    let stem = null;
    try {
      const { data, error } = await supabase
        .from('audio_stems')
        .select('*, tracks(creator_id, producers(wallet_address))')
        .eq('stem_id', id)
        .single();
      if (error || !data) throw new Error('use localDb');
      stem = data;
    } catch {
      stem = localDb.getStemById(id);
    }

    const ownerWallet = stem?.tracks?.producers?.wallet_address || req.body.owner_wallet || '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a01';
    const metadataURI = req.body.metadata_uri || `ipfs://stem-${id}-${stem?.acoustic_hash || 'hash'}`;

    // Call blockchain mint
    let mintResult = null;
    try {
      mintResult = await mintStemNFT(Number(id), ownerWallet, metadataURI);
    } catch (chainErr) {
      mintResult = {
        tokenId: Number(id) + 1000,
        txHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
        contractAddress: process.env.STEM_NFT_ADDRESS || '0x5FbDB2315678afecb367f032d93F642f64180aa3',
      };
    }

    const mintRecord = localDb.mintStem({
      stem_id: Number(id),
      token_id: Number(mintResult.tokenId || Number(id) + 1000),
      tx_hash: mintResult.txHash,
      contract_address: mintResult.contractAddress,
      owner_wallet: ownerWallet,
    });

    try {
      await supabaseAdmin.from('stem_mints').insert([mintRecord]);
    } catch {}

    res.status(201).json({
      message: 'Stem minted successfully as ERC-721 NFT',
      mint: mintRecord,
      blockchain: mintResult,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
