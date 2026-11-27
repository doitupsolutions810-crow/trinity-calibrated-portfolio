# Trinity Calibrated Portfolio

Inquiry ranked by honesty. Brier scores, novelty penalties, and expected value per token-hour decide what the Archivist pursues.

## Run

```bash
cd backend && npm install && MOCK=1 npm run dev
curl -X POST localhost:4203/api/portfolio/record -H 'content-type: application/json' -d '{"programId":"demo","predicted":0.8,"actual":0.2}'
curl localhost:4203/api/portfolio/rank
curl localhost:4203/api/portfolio/reliability
```

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/portfolio/record` | Record predicted vs actual |
| GET | `/api/portfolio/rank` | Ranked by funding x novelty x EV |
| GET | `/api/portfolio/reliability` | Reliability diagram |
| POST | `/api/portfolio/audit` | Adversarial audit |
| POST | `/api/chamber/run` | Run and auto-promote |
