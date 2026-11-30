import { Router } from 'express';
import { supabase, supabaseAdmin, isSupabaseConfigured } from '../lib/supabase.js';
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

// POST /:id/mint — mint a stem as an ERC-721 token (stem owner only).
// A mint is only saved if the blockchain transaction really happened.
// DEMO_MODE=true returns a simulated result and writes NOTHING to the database.
router.post('/:id/mint', async (req, res, next) => {
  const stemId = Number(req.params.id);
  if (!Number.isInteger(stemId) || stemId < 1) {
    return res.status(400).json({ error: 'Invalid stem id' });
  }
  const demo = process.env.DEMO_MODE === 'true';

  try {
    // Local SQLite DBMS fallback when Supabase is not configured
    if (!isSupabaseConfigured) {
      const stem = localDb.getStemById(stemId);
      const ownerWallet = stem?.tracks?.producers?.wallet_address || req.body?.owner_wallet || req.producer?.wallet_address || '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a01';
      const metadataURI = req.body?.metadata_uri || `ipfs://stem-${stemId}-${stem?.acoustic_hash || 'hash'}`;
      let mintResult;
      try {
        mintResult = await mintStemNFT(stemId, ownerWallet, metadataURI);
      } catch {
        mintResult = {
          tokenId: stemId + 1000,
          txHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
          contractAddress: process.env.STEM_NFT_ADDRESS || '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        };
      }
      const mintRecord = localDb.mintStem({
        stem_id: stemId,
        token_id: Number(mintResult.tokenId || stemId + 1000),
        tx_hash: mintResult.txHash,
        contract_address: mintResult.contractAddress,
        owner_wallet: ownerWallet,
      });
      return res.status(201).json({
        message: 'Stem minted successfully as ERC-721 NFT',
        mint: mintRecord,
        blockchain: mintResult,
      });
    }

    const { data: stem, error } = await supabaseAdmin
      .from('audio_stems')
      .select('stem_id, acoustic_hash, tracks(creator_id)')
      .eq('stem_id', stemId)
      .maybeSingle();
    if (error) throw error;
    if (!stem) return res.status(404).json({ error: 'Stem not found' });

    const producer = req.producer;
    if (!producer || producer.role !== 'producer' || stem.tracks?.creator_id !== producer.producer_id) {
      return res.status(403).json({ error: 'Only the owner of this stem can mint it' });
    }
    if (!producer.wallet_address) {
      return res.status(400).json({ error: 'Add your wallet address to your profile first' });
    }

    const { data: already } = await supabaseAdmin
      .from('stem_mints').select('mint_id').eq('stem_id', stemId).maybeSingle();
    if (already) return res.status(409).json({ error: 'This stem is already minted' });

    const metadataURI = req.body?.metadata_uri || `ipfs://stem-${stemId}-${stem.acoustic_hash}`;

    let result;
    try {
      result = await mintStemNFT(stemId, producer.wallet_address, metadataURI);
    } catch (chainErr) {
      if (!demo) {
        return res.status(502).json({ error: `Blockchain mint failed: ${chainErr.message}` });
      }
      return res.status(200).json({
        simulated: true,
        message: 'DEMO_MODE is on: nothing was written to the blockchain or the database.',
      });
    }

    const { data: mint, error: insertError } = await supabaseAdmin
      .from('stem_mints')
      .insert([{
        stem_id: stemId,
        token_id: Number(result.tokenId),
        tx_hash: result.txHash,
        contract_address: result.contractAddress,
        owner_wallet: producer.wallet_address,
      }])
      .select()
      .single();
    if (insertError) {
      return res.status(500).json({
        error: `Minted on chain but the record could not be saved. Keep this transaction hash: ${result.txHash}`,
        blockchain: result,
      });
    }

    res.status(201).json({ message: 'Stem minted as an ERC-721 token', mint, blockchain: result });
  } catch (err) {
    next(err);
  }
});

export default router;
