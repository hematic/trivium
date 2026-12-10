# Trivium

A self-hosted, browser-based quiz game with configurable boards, guest buzzers,
host controls and a separate screen-share display. Bring your own clues and
media; voice and video calls use a separate service.

## Run with Docker Compose

Install Docker with Compose, then:

1. Copy `.env.example` to `.env`. Set a strong `POSTGRES_PASSWORD`, an
   administrator username and a unique `BOOTSTRAP_PASSWORD` of at least
   12 characters. Keep this file private.
2. Run `docker compose up --build -d`.
3. Open `http://localhost:3000` and sign in with the bootstrap credentials.
   Change `PORT` in `.env` if the host port is occupied.

The app binds to localhost by default. To invite remote players, put a
TLS-enabled reverse proxy on the host in front of it and provide a public HTTPS
hostname. The proxy must forward WebSocket upgrades at `/ws`. For example, a
host-installed Caddy can use `reverse_proxy 127.0.0.1:3000`. If the app is
behind exactly one trusted proxy, set `TRUST_PROXY_HOPS=1` in `.env`; configure
your proxy to overwrite untrusted forwarding headers. Keep the value at `0`
when accessing the app directly. Do not expose administrator credentials or
invitation links over untrusted HTTP.

The first administrator is created only when the database has no administrators.
Changing bootstrap environment variables later does not change that account's
password. Signed-in administrators can generate one-time invitation links,
valid for seven days, for other administrators. Administrators can access only
their own boards and games. Keep administrator access and database backups safe;
there is no password-reset or email service.

Accounts and boards are stored in the `trivium-data` PostgreSQL volume. Back up
the database regularly; for example, `docker compose exec -T db pg_dump -U
trivium trivium > trivium-backup.sql`. Backups contain private answers and
password hashes and must be protected. `docker compose down` stops the app;
adding `--volumes` deletes the database. Do not change the database password in
`.env` without also rotating the password in the existing PostgreSQL database.

## Create and host a game

1. Create a board and choose the number of rounds, categories and clues. The
   default is two rounds with six categories and five clues each. Fill every
   category, clue and private correct response. Edit values and Daily Double
   checkboxes as desired; the default Daily Double positions are randomized.
   Add Final and optional tiebreaker clues. Board dimensions are chosen when the
   grid is created.
2. Create a lobby, choose the player limit and adjust timers if desired. Share
   the player invitation with contestants, and open the display link in a
   separate window for screen sharing. Keep the host page and its links private.
   Players join as guests and can reconnect in the same tab while the server
   remains running. Each player can save a private reconnect link to recover a
   lost tab; anyone with that link can act as that player. Players must join
   before the game starts.
3. Choose the first player in control. The host selects clues on their behalf,
   reads or plays the clue, and opens buzzing. Players may buzz on their own
   devices, then respond aloud in the external call or privately type a
   response. The host judges correctness and question phrasing. Use “Spoken
   response received” before the timer expires when judging a spoken response.
4. For a Daily Double, the player in control privately wagers before the clue
   appears. At the end of a round, the host selects a lowest-scoring player to
   start the next round. In Final, eligible players submit private wagers and
   written responses. The host judges them in score order; judged responses and
   wagers are then shown on the display. Ties for first place use tiebreaker
   clues; the host can add another if the supply runs out.

The default board values are $200–$1,000 in round one and $400–$2,000 in round
two, with one and two Daily Doubles respectively. Early buzzes are locked out
for 250 ms by default. The default buzz and response windows are five seconds;
Final wagers and responses each default to 30 seconds. The host can pause or
end a timer early. A missing Final wager forfeits participation; a missing
response is incorrect. Only positive-score players may enter Final.

The display receives public clues and approved contestant reveals, but never
the stored correct responses or unrevealed wagers. Do not put an answer in a
public clue or category. Game state is held in one server process: a restart
ends active games, while persisted boards and accounts remain. A disconnected
host pauses a running game; reconnect and resume it from the host page. Do not
scale the application to multiple instances.

## Media

Clues can combine text with direct browser-playable image, audio and video
URLs, or YouTube watch, short and embed links. YouTube embeds use the
privacy-enhanced player. Media is loaded directly by viewers' browsers, not
downloaded or hosted by Trivium; providers may log viewers' IP addresses,
block embedding or change availability. Use HTTPS media on an HTTPS site to
avoid mixed-content blocking. Browser autoplay and audio-sharing restrictions
may require the host to start playback and enable screen-share audio manually.
Playback is not synchronized across player browsers.

## Development

Use Node.js 24 and PostgreSQL. Run `npm ci`, then `npm test` for type checks,
the production build and automated tests. To run the multi-browser test, run
`npx playwright install --only-shell chromium` once and then `npm run test:e2e`.
Set `DATABASE_URL`, or `PGHOST`,
`PGUSER`, `PGPASSWORD` and `PGDATABASE`, along with the bootstrap variables,
and run `npm start` after building. Active games are deliberately in-memory.
