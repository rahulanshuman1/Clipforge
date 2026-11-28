# ClipForge - YouTube link to AI-cut vertical shorts
Stack: React (Vercel) + Express/ffmpeg/yt-dlp (Render, Docker) + MongoDB Atlas + Gemini.
## Deploy
1. MongoDB Atlas: create a cluster, copy the connection string.
2. Render: New > Blueprint from this repo (render.yaml). Set MONGODB_URI, GEMINI_API_KEY, CLIENT_URL (your Vercel URL).
3. Vercel: import repo, root directory `client`, env VITE_API_URL = your Render URL.
## Notes
- Main input is video upload (up to 500 MB); Gemini listens to the audio, so captions aren't needed. The YouTube link tab is a fallback and often blocked.
- Clips live on Render's ephemeral disk; move /tmp/clips to S3/R2 for long-term storage.
- YouTube may block downloads from datacenter IPs; add file upload or cookies/proxy for reliable ingestion.
- Use only with videos you own or have permission to use (enforced by a consent checkbox).
