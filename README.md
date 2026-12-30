# Stationsdeutsch

Learn 220 German words for things you find in a hospital, with pictures, articles and pronunciation. Made for nurses, carers and trainees who are learning German for work.

- **Learn**: flashcards with spaced repetition. Words you forget come back within the round, words you know come back days or weeks later.
- **Quiz**: match pictures or meanings, choose *der, die* or *das*, or type the word.
- **Words**: search all 220 words in German or English and listen to them.
- **Today**: what is due, your streak, progress by topic and the words you get wrong most.

It works on phones and computers, by keyboard or touch, in light and dark mode.

## Run it

Needs Node.js 24 or newer.

```bash
npm install
npm run dev        # http://localhost:5170, reloads as you edit
```

As in production:

```bash
npm run build
npm start          # http://localhost:4700
```

Or with Docker: `docker compose up --build`, then open http://localhost:4700.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `4700` | Address to listen on |
| `DATABASE_PATH` | `data/stationsdeutsch.db` | SQLite file, created on first start |
| `COOKIE_SECURE` | `true` in production | Send the session cookie over HTTPS only. Set it to `false` to use plain HTTP on a home network. |
| `TRUST_PROXY` | `false` | Set it to `true` only behind a reverse proxy, so sign-in limits see the real client address |

To back up a running app: `sqlite3 data/stationsdeutsch.db ".backup backup.db"`.

## How it is built

| Folder | Contents |
|---|---|
| `server/` | Fastify API and SQLite, using Node's built-in driver. Node runs the TypeScript directly, so the server has no build step. |
| `web/` | React app, built with Vite |
| `shared/` | Types, review scheduling and answer checking |
| `scripts/` | Rebuilds the word list and pictures from the source PDF |

- **Reviews are never counted twice.** The browser gives each review an id, so it can safely retry when a response gets lost.
- **Quizzes are graded on the server**, and only the first answer counts.
- **Quiz options are never ambiguous.** Some words share a meaning (*Steckbecken* and *Bettpfanne*) or have pictures that look alike. They are never offered against each other.
- **Days follow the learner's time zone**, including clock changes.
- **Accounts:** passwords are hashed with scrypt, session tokens are stored only as hashes, and sign-in attempts are limited. Cross-site writes are blocked.

## Tests

```bash
npm run typecheck
npm test             # logic, vocabulary data and API
npm run test:e2e     # desktop and phone; first run: npx playwright install chromium
```

## The word list

The words, translations and pictures come from *krankenhaus_vokabeln_220_mit_fotos.pdf*. That list has no articles, so they were added by hand in `scripts/extract-vocabulary.mjs`. To rebuild everything from the PDF (needs `poppler-utils`):

```bash
node scripts/extract-vocabulary.mjs path/to/file.pdf
```

The photos are from Wikimedia Commons under free licences. The **Words** page links each one to its file page, which names the author and licence. The rest are drawings from the PDF.
