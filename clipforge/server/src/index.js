import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { GoogleAIFileManager, FileState } from '@google/generative-ai/server';
import multer from 'multer';
const run = promisify(execFile);
const { JWT_SECRET, CLIENT_URL, MONGODB_URI, PORT = 10000 } = process.env;
const OUT = '/tmp/clips'; fs.mkdirSync(OUT, { recursive: true });

const User = mongoose.model('User', new mongoose.Schema({
  name: String, email: { type: String, unique: true, lowercase: true }, password: String }, { timestamps: true }));
const Job = mongoose.model('Job', new mongoose.Schema({
  user: { type: mongoose.Types.ObjectId, index: true }, url: String, status: { type: String, default: 'queued' },
  error: String, source: { type: String, default: 'link' }, fileName: String, clips: [{ title: String, file: String }] }, { timestamps: true }));

const UP = '/tmp/uploads'; fs.mkdirSync(UP, { recursive: true });
const upload = multer({ dest: UP, limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_, f, cb) => cb(f.mimetype.startsWith('video/') ? null : new Error('Upload a video file (MP4, MOV, WebM).'), f.mimetype.startsWith('video/')) });
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: CLIENT_URL }));
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60e3, max: 50 }));
app.use('/files', express.static(OUT));
app.get('/health', (_, r) => r.send('ok'));

const sign = u => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' });
const auth = (req, res, next) => {
  try { req.uid = jwt.verify((req.headers.authorization || '').slice(7), JWT_SECRET).id; next(); }
  catch { res.status(401).json({ error: 'Please sign in again.' }); }
};
const reg = z.object({ name: z.string().min(2).max(60), email: z.string().email(), password: z.string().min(8).max(100) });
app.post('/api/auth/register', async (req, res) => {
  const p = reg.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Enter a name, a valid email and a password of 8+ characters.' });
  if (await User.findOne({ email: p.data.email })) return res.status(409).json({ error: 'That email is already registered.' });
  const u = await User.create({ ...p.data, password: await bcrypt.hash(p.data.password, 12) });
  res.json({ token: sign(u), user: { name: u.name, email: u.email } });
});
app.post('/api/auth/login', async (req, res) => {
  const u = await User.findOne({ email: String(req.body.email || '').toLowerCase() });
  if (!u || !(await bcrypt.compare(String(req.body.password || ''), u.password)))
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  res.json({ token: sign(u), user: { name: u.name, email: u.email } });
});

const YT = /^https:\/\/(www\.|m\.)?(youtube\.com\/watch\?v=|youtu\.be\/)[\w-]{11}/;
app.post('/api/jobs', auth, async (req, res) => {
  const { url, rights } = req.body;
  if (!YT.test(url || '')) return res.status(400).json({ error: 'Paste a valid YouTube video link.' });
  if (rights !== true) return res.status(400).json({ error: 'Confirm you own this video or have permission to use it.' });
  if (await Job.countDocuments({ user: req.uid, status: { $in: ['queued', 'processing'] } }) >= 2)
    return res.status(429).json({ error: 'Two videos are already processing. Wait for one to finish.' });
  const job = await Job.create({ user: req.uid, url });
  process_(job).catch(() => {});
  res.json(job);
});
app.post('/api/jobs/upload', auth, (req, res) => upload.single('video')(req, res, async err => {
  const drop = () => req.file && fs.rmSync(req.file.path, { force: true });
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Video is over 500 MB.' : err.message });
  if (!req.file) return res.status(400).json({ error: 'Choose a video file to upload.' });
  if (req.body.rights !== 'true') { drop(); return res.status(400).json({ error: 'Confirm you own this video or have permission to use it.' }); }
  if (await Job.countDocuments({ user: req.uid, status: { $in: ['queued', 'processing'] } }) >= 2) {
    drop(); return res.status(429).json({ error: 'Two videos are already processing. Wait for one to finish.' }); }
  const job = await Job.create({ user: req.uid, source: 'upload', url: '', fileName: req.file.originalname.slice(0, 120) });
  fs.mkdirSync(`${OUT}/${job.id}`, { recursive: true });
  fs.renameSync(req.file.path, `${OUT}/${job.id}/src.mp4`);
  process_(job).catch(() => {});
  res.json(job);
}));
app.delete('/api/jobs/failed', auth, async (req, res) => {
  const bad = await Job.find({ user: req.uid, status: 'failed' });
  bad.forEach(j => fs.rmSync(`${OUT}/${j.id}`, { recursive: true, force: true }));
  await Job.deleteMany({ user: req.uid, status: 'failed' }); res.json({ ok: true });
});
app.delete('/api/jobs/:id', auth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid job.' });
  const j = await Job.findOneAndDelete({ _id: req.params.id, user: req.uid });
  if (j) fs.rmSync(`${OUT}/${j.id}`, { recursive: true, force: true });
  res.json({ ok: true });
});
app.get('/api/jobs', auth, async (req, res) =>
  res.json(await Job.find({ user: req.uid }).sort('-createdAt').limit(30)));

const vttText = s => s.split('\n').filter(l => l && !/-->|^WEBVTT|^Kind|^Language/.test(l)).join(' ').replace(/<[^>]+>/g, '');
const PROMPT = 'Pick up to 4 non-overlapping segments of 20-59 seconds that work as standalone viral shorts (strong hook, complete thought, starts at the beginning of a sentence). Return JSON: [{"title":string,"start":seconds,"end":seconds}].';
async function pickFromAudio(dir) {
  await run('ffmpeg', ['-y', '-i', `${dir}/src.mp4`, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', `${dir}/a.mp3`], { timeout: 300e3 });
  const fm = new GoogleAIFileManager(process.env.GEMINI_API_KEY);
  const up = await fm.uploadFile(`${dir}/a.mp3`, { mimeType: 'audio/mp3' });
  let f = up.file;
  for (let i = 0; i < 40 && f.state === FileState.PROCESSING; i++) { await new Promise(r => setTimeout(r, 3000)); f = await fm.getFile(f.name); }
  if (f.state !== FileState.ACTIVE) throw new Error('Gemini could not process the audio.');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: 'gemini-2.0-flash', generationConfig: { responseMimeType: 'application/json' } });
  const r = await model.generateContent([{ fileData: { mimeType: f.mimeType, fileUri: f.uri } }, { text: 'Listen to this audio. ' + PROMPT }]);
  fm.deleteFile(f.name).catch(() => {});
  return JSON.parse(r.response.text());
}
async function pickFromCaptions(dir) {
  const vtt = fs.readdirSync(dir).find(f => f.endsWith('.vtt'));
  const lines = vtt ? fs.readFileSync(`${dir}/${vtt}`, 'utf8').split('\n\n').map(b => {
    const m = b.match(/(\d\d):(\d\d):(\d\d)\.\d+ -->/); return m ? `[${+m[1] * 3600 + +m[2] * 60 + +m[3]}s] ${vttText(b)}` : '';
  }).filter(Boolean).join('\n').slice(0, 60000) : '';
  if (!lines) throw new Error('This video has no captions. Upload the video file instead.');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: 'gemini-2.0-flash', generationConfig: { responseMimeType: 'application/json' } });
  return JSON.parse((await model.generateContent(`${PROMPT}\n${lines}`)).response.text());
}
async function process_(job) {
  const dir = `${OUT}/${job.id}`; fs.mkdirSync(dir, { recursive: true });
  try {
    job.status = 'processing'; await job.save();
    let raw;
    if (job.source === 'upload') raw = await pickFromAudio(dir);
    else {
      try {
        await run('yt-dlp', ['-f', 'mp4[height<=720]/best[height<=720]', '--write-auto-subs', '--sub-langs', 'en.*', '--sub-format', 'vtt',
          '--max-filesize', '500M', '--match-filter', 'duration<3600', '-o', `${dir}/src.%(ext)s`, job.url], { timeout: 600e3 });
      } catch (e) { throw new Error('YouTube blocked the download from our server. Upload the video file instead.'); }
      raw = await pickFromCaptions(dir);
    }
    const picks = raw.filter(c => c.end - c.start >= 10 && c.end - c.start <= 60).slice(0, 4);
    for (const [i, c] of picks.entries()) {
      const file = `${job.id}/clip${i + 1}.mp4`;
      await run('ffmpeg', ['-y', '-ss', String(c.start), '-to', String(c.end), '-i', `${dir}/src.mp4`,
        '-vf', 'crop=ih*9/16:ih,scale=720:1280', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', `${OUT}/${file}`], { timeout: 300e3 });
      job.clips.push({ title: String(c.title).slice(0, 100), file }); await job.save();
    }
    for (const f of ['src.mp4', 'a.mp3']) fs.rmSync(`${dir}/${f}`, { force: true });
    job.status = picks.length ? 'done' : 'failed'; if (!picks.length) job.error = 'No suitable clips found.';
  } catch (e) { console.error('job failed', job.id, e.message);
    const known = /^(YouTube blocked|This video has no captions|Gemini could not)/.test(e.message);
    job.status = 'failed'; job.error = known ? e.message : 'We could not make shorts from this video. Try a different video or upload it again.'; }
  await job.save();
}
mongoose.connect(MONGODB_URI).then(() => app.listen(PORT, () => console.log('API on', PORT)));
