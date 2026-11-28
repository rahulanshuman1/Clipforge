import { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate, Link } from 'react-router-dom';
const API = import.meta.env.VITE_API_URL;
const tok = () => localStorage.getItem('cf_token');
async function api(path, body, method) {
  const r = await fetch(API + path, { method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok() }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && tok()) { localStorage.removeItem('cf_token'); location.href = '/login'; }
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
}
const friendly = e => !e ? '' : /^(Command failed|Error:)/.test(e) || /yt-dlp/.test(e)
  ? 'YouTube blocked the download from our server. Upload the video file instead.' : e;
const COLORS = ['#f5a623', '#22d3ee', '#ff4d8d', '#34d399', '#e5e7eb'];

function Lamp() {
  return (<svg className="lamp" viewBox="0 0 300 380" aria-hidden="true">
    <defs><linearGradient id="beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--glow)" stopOpacity=".5"/><stop offset="1" stopColor="var(--glow)" stopOpacity="0"/></linearGradient></defs>
    <polygon className="beam" points="110,110 520,-60 520,420" fill="url(#beam)"/>
    <ellipse cx="110" cy="350" rx="70" ry="12" fill="#0b1217"/>
    <path d="M110 345 L80 210 L150 95" stroke="#2a3a44" strokeWidth="9" fill="none" strokeLinecap="round"/>
    <path d="M60 110 Q110 20 175 95 Z" fill="#1a232a"/>
    <ellipse cx="118" cy="104" rx="55" ry="12" fill="var(--glow)" className="bulb"/>
  </svg>);
}
function Shell({ children }) {
  const [c, setC] = useState(COLORS[1]);
  return (<main className="scene" style={{ '--glow': c }}>
    <div className="dots" role="group" aria-label="Lamp colour">{COLORS.map(x =>
      <button key={x} style={{ background: x }} aria-label={'Lamp colour ' + x} onClick={() => setC(x)} className={x === c ? 'on' : ''}/>)}</div>
    <Lamp/>{children}</main>);
}
function AuthPage({ mode }) {
  const nav = useNavigate(); const reg = mode === 'register';
  const [f, setF] = useState({ name: '', email: '', password: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const submit = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const d = await api('/api/auth/' + mode, f); localStorage.setItem('cf_token', d.token); localStorage.setItem('cf_name', d.user.name); location.href = '/'; }
    catch (x) { setErr(x.message); } setBusy(false);
  };
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (<Shell><form className="card" onSubmit={submit}>
    <h1>{reg ? 'Create your account' : 'Welcome back'}</h1>
    <p className="sub">{reg ? 'Turn long videos into shorts in minutes' : 'Sign in to continue to ClipForge'}</p>
    <div className="tabs"><Link to="/login" className={!reg ? 'act' : ''}>Sign in</Link><Link to="/register" className={reg ? 'act' : ''}>Sign up</Link></div>
    {reg && <label>Name<input value={f.name} onChange={set('name')} required autoComplete="name" placeholder="Your name"/></label>}
    <label>Email<input type="email" value={f.email} onChange={set('email')} required autoComplete="email" placeholder="you@example.com"/></label>
    <label>Password<span className="pw"><input type={show ? 'text' : 'password'} value={f.password} onChange={set('password')} required minLength={reg ? 8 : 1}
      autoComplete={reg ? 'new-password' : 'current-password'} placeholder={reg ? 'At least 8 characters' : 'Enter password'}/>
      <button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span></label>
    {err && <p className="err" role="alert">{err}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Please wait…' : reg ? 'Create account' : 'Sign in'}</button>
  </form></Shell>);
}
function Dashboard() {
  const [url, setUrl] = useState(''); const [rights, setRights] = useState(false);
  const [file, setFile] = useState(null); const [pct, setPct] = useState(0); const [tab, setTab] = useState('upload');
  const [jobs, setJobs] = useState([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = () => api('/api/jobs').then(setJobs).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const go = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await api('/api/jobs', { url, rights }); setUrl(''); load(); } catch (x) { setErr(x.message); } setBusy(false);
  };
  const send = e => {
    e.preventDefault(); setErr('');
    if (!file) return setErr('Choose a video file first.');
    const fd = new FormData(); fd.append('rights', 'true'); fd.append('video', file);
    const x = new XMLHttpRequest(); setBusy(true); setPct(0);
    x.open('POST', API + '/api/jobs/upload'); x.setRequestHeader('Authorization', 'Bearer ' + tok());
    x.upload.onprogress = ev => ev.lengthComputable && setPct(Math.round(ev.loaded / ev.total * 100));
    x.onload = () => { setBusy(false); if (x.status === 200) { setFile(null); load(); } else { try { setErr(JSON.parse(x.responseText).error); } catch { setErr('Upload failed.'); } } };
    x.onerror = () => { setBusy(false); setErr('Upload failed. Check your connection and try again.'); };
    x.send(fd);
  };
  const share = async c => {
    const link = `${API}/files/${c.file}`;
    try { const b = await (await fetch(link)).blob();
      const file = new File([b], 'short.mp4', { type: 'video/mp4' });
      if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: c.title });
    } catch {}
    if (navigator.share) return navigator.share({ title: c.title, url: link });
    window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(c.title + ' ' + link));
  };
  return (<div className="dash" style={{ '--glow': COLORS[1] }}>
    <header><b>ClipForge</b><span>{localStorage.getItem('cf_name')} <button onClick={() => { localStorage.clear(); location.href = '/login'; }}>Sign out</button></span></header>
    <form className="card wide" onSubmit={tab === 'upload' ? send : go}>
      <h1>Make shorts from a video</h1><p className="sub">Gemini finds the best moments and cuts them into vertical shorts.</p>
      <div className="tabs"><button type="button" className={tab === 'upload' ? 'act' : ''} onClick={() => setTab('upload')}>Upload video</button>
        <button type="button" className={tab === 'link' ? 'act' : ''} onClick={() => setTab('link')}>YouTube link</button></div>
      {tab === 'upload' ? <label className="drop">
        <input type="file" accept="video/*" onChange={e => setFile(e.target.files[0] || null)}/>
        {file ? file.name : 'Choose a video file (up to 500 MB)'}</label>
      : <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" required/>}
      {tab === 'link' && <p className="sub">Links only work for videos with captions and may be blocked by YouTube. Uploading is more reliable.</p>}
      <label className="chk"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)}/> I own this video or have permission to make clips from it</label>
      {busy && tab === 'upload' && <div className="bar"><i style={{ width: pct + '%' }}/></div>}
      {err && <p className="err" role="alert">{err}</p>}
      <button className="primary" disabled={busy || !rights}>{busy && tab === 'upload' ? `Uploading ${pct}%` : 'Generate shorts'}</button>
    </form>
    {jobs.some(j => j.status === 'failed') && <button className="btn clear" onClick={() => api('/api/jobs/failed', null, 'DELETE').then(load)}>Clear failed</button>}
    {jobs.length === 0 && <p className="sub c">Your shorts will appear here.</p>}
    {jobs.map(j => { const run = j.status === 'processing' || j.status === 'queued';
      return (<section key={j._id} className={'job ' + j.status}>
      <div className="jh"><p className="u">{j.fileName || j.url}</p>
        <span className={'pill ' + j.status}>{run ? 'Working…' : j.status === 'done' ? 'Ready' : 'Failed'}</span>
        {!run && <button className="x" aria-label="Remove" onClick={() => api('/api/jobs/' + j._id, null, 'DELETE').then(load)}>×</button>}</div>
      {run && <p className="sub">Finding the best moments. This can take a few minutes.</p>}
      {j.status === 'failed' && <p className="msg">{friendly(j.error)}</p>}
      <div className="grid">{j.clips.map(c => (<figure key={c.file}>
        <video src={`${API}/files/${c.file}`} controls playsInline preload="metadata"/>
        <figcaption>{c.title}</figcaption>
        <a className="btn" href={`${API}/files/${c.file}`} download>Download</a>
        <button className="btn" onClick={() => share(c)}>Share</button></figure>))}</div></section>); })}
  </div>);
}
export default function App() {
  return (<Routes>
    <Route path="/login" element={<AuthPage mode="login"/>}/><Route path="/register" element={<AuthPage mode="register"/>}/>
    <Route path="/" element={tok() ? <Dashboard/> : <Navigate to="/login"/>}/><Route path="*" element={<Navigate to="/"/>}/>
  </Routes>);
}
