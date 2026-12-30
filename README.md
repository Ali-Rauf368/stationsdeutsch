# Stationsdeutsch

Learn 220 German words for things you find in a hospital, with pictures, articles and pronunciation. Made for nurses, carers and trainees who are learning German for work.

- **Learn**: flashcards with spaced repetition. Words you forget come back within the round, words you know come back days or weeks later.
- **Quiz**: match pictures or meanings, choose *der, die* or *das*, type the word, or recognise it by ear.
- **Words**: search all 220 words in German or English and listen to them.
- **Today**: what is due, your streak, progress by topic and the words you get wrong most.

- **Classes**: a teacher creates a class, shares its code, sets homework by topic and sees how each learner is doing. Learners see what the teacher can see before they join, and can leave at any time.
- **Offline**: learn without a connection. Answers are kept on the device and sent when it is back. You can also install the app on your home screen.
- **Your data**: download everything stored about you, or delete your account.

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

Offline mode needs HTTPS, except on `localhost`. There is no password reset by email yet.

## How it is built

| Folder | Contents |
|---|---|
| `server/` | Fastify API and SQLite, using Node's built-in driver. Node runs the TypeScript directly, so the server has no build step. |
| `web/` | React app, built with Vite |
| `shared/` | Types, review scheduling and answer checking |
| `scripts/` | Rebuilds the word list and pictures from the source PDF |

- **Learning never waits for the network.** The browser schedules each answer with the same code as the server, stores it, and sends it in the background. Every answer has its own id, so sending it again after a lost response never counts twice. Late answers count for the day they were given and never undo a newer one from another device.
- **Private data stays out of the offline cache.** The service worker only stores the app and pictures. Saved progress is removed at sign-out. Unsent answers stay on the device, for that account only.
- **Quizzes are graded on the server**, and only the first answer counts.
- **Quiz options are never ambiguous.** Some words share a meaning (*Steckbecken* and *Bettpfanne*) or have pictures that look alike. They are never offered against each other.
- **Days follow the learner's time zone**, including clock changes.
- **Database changes are numbered migrations** that run at startup. A test upgrades a first-release database.
- **Accounts:** passwords are hashed with scrypt, session tokens are stored only as hashes, and sign-in attempts are limited per account, so a whole class can use one network. Cross-site writes are blocked.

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
