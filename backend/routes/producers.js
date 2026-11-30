import { Router } from 'express';
import { supabase, supabaseAdmin } from '../lib/supabase.js';
import { validateWalletField } from '../middleware/validateWallet.js';
import { localDb } from '../lib/localDb.js';

const router = Router();

// GET / — list all public producers ordered by reputation
router.get('/', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('v_public_producers')
      .select('*')
      .order('reputation_score', { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.json(localDb.getProducers());
  }
});

// POST / — create a new producer
router.post('/', validateWalletField('wallet_address'), async (req, res, next) => {
  const { username, wallet_address, email } = req.body;
  try {
    const { data, error } = await supabaseAdmin
      .from('producers')
      .insert([{ username, wallet_address, email }])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(201).json(localDb.createProducer({ username, wallet_address, email }));
  }
});

// GET /:id — producer + their tracks
router.get('/:id', async (req, res, next) => {
  const { id } = req.params;
  try {
    const { data: producer, error: pErr } = await supabase
      .from('v_public_producers')
      .select('*')
      .eq('producer_id', id)
      .single();

    if (pErr) throw pErr;

    const { data: tracks, error: tErr } = await supabase
      .from('tracks')
      .select('*')
      .eq('creator_id', id);

    if (tErr) throw tErr;

    res.json({ ...producer, tracks });
  } catch (err) {
    res.json(localDb.getProducerById(id));
  }
});

// GET /:id/reputation — just the reputation score
router.get('/:id/reputation', async (req, res, next) => {
  const { id } = req.params;
  try {
    const { data, error } = await supabase
      .from('producers')
      .select('reputation_score')
      .eq('producer_id', id)
      .single();

    if (error) throw error;
    res.json({ reputation_score: data.reputation_score });
  } catch (err) {
    res.json({ reputation_score: localDb.getProducerReputation(id) });
  }
});

export default router;
