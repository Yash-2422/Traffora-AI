# Deploying Traffora-AI

Two parts: the **backend** (needs SUMO, so it runs in Docker on a server) and the **frontend** (static files).
Nothing here was run by the author: the development sandbox has no Docker, no SUMO and no internet. Test each step.

## 0. Know the limits first
* One simulation per server. Everyone who opens the site sees and controls the **same** run (`POST /simulation/start|stop|step` are open to anyone who can reach the URL). For a public demo use an unlisted URL.
* SUMO + scikit-learn need about 1 GB RAM. Free tiers with 512 MB will likely run out of memory.
* Keep `--workers 1` (already set): the shared simulation lives in memory.

## 1. Test the container locally
```powershell
docker build -t traffora-api .
docker run --rm -p 8000:8000 -e TRAFFORA_CORS_ORIGINS=http://localhost:5173 traffora-api
```
Open http://localhost:8000/docs, call `POST /simulation/start`, then `GET /city-state`.
If `import traci` or `sumo` fails, check `docker run --rm traffora-api sh -c 'cat /sumo_home.txt; ls $(cat /sumo_home.txt)/bin | head'`.

## 2. Backend host (any Docker host)
Render / Railway / Fly.io / a VPS all work: create a web service from this repo's `Dockerfile`, 1 GB+ RAM, port 8000 (the app also honours `$PORT`).
Set the environment variable `TRAFFORA_CORS_ORIGINS` to your frontend's exact URL (comma-separate several, never `*`).
Health check path: `/health`.

## 3. Frontend host (Vercel or Netlify)
* Root directory: `frontend`, build command `npm run build`, output `dist`.
* Environment variable at build time: `VITE_API_BASE_URL=https://<your-backend-url>` (no trailing slash).
* `frontend/vercel.json` makes page refreshes on `/emergency`, `/driver`… work. On Netlify add a `_redirects` file with `/* /index.html 200`.
* Mixed content: if the frontend is `https`, the backend must be `https` too (hosts above provide it).

## 4. After deploying
1. Open the frontend; the top bar must say Connected. If not: browser console -> CORS error means `TRAFFORA_CORS_ORIGINS` doesn't exactly match the frontend URL.
2. Start the simulation from the app; the ambulance appears around simulation time 1500 s (use Step with a large n to get there quickly).
