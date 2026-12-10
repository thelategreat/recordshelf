# RecordShelf

RecordShelf is a personal shelf for albums in your Plex music library. It uses Python and Flask, PostgreSQL, and plain HTML, CSS and JavaScript.

## Start locally

Install Python 3.11 or newer. Start Docker Desktop if you want to use the included PostgreSQL service. You can also create a database on an existing PostgreSQL installation and set its connection string in `DATABASE_URL`.

```sh
cd ~/recordshelf
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
```

Edit `.env` and set `PLEX_URL` to your Plex server's address, including its port, and `PLEX_TOKEN` to a token with access to your music library. [Plex explains how to find a token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/). Keep the token in `.env`, which is ignored by Git. If your library is on another machine, use its LAN address, such as `http://192.168.1.10:32400`. Set `PLEX_LIBRARY` if you want to show just one music library.

```sh
docker compose up -d --wait db
set -a
source ./.env
set +a
.venv/bin/python app.py
```

Open [RecordShelf](http://127.0.0.1:8787). The app creates its database tables on startup. Skip the Docker command when using an existing database.

## Use it

- Search your library by album or artist. Create a shelf with **+**, open an album and check the shelves it belongs on. An album can sit on multiple shelves.
- Select **Play here** or an individual track. The browser plays the album in order and saves its position about every five seconds and when you pause. Open the album again and select **Resume** to pick up where you left off. Browser playback depends on the browser supporting the original audio format.
- Select **Find Plex players** to look for players advertised to your Plex server. Select a player and choose **Play on device**, then use the buttons at the bottom for pause, resume, previous and next. For a compatible WiiM, [enable Headless Plexamp in WiiM Home](https://faq.wiimhome.com/en/support/solutions/articles/72000662094). Player discovery and commands depend on the device and Plex client version. A Plex player's listening position is managed by that player.

To open RecordShelf from another device on a trusted home network, set `RECORDSHELF_HOST=0.0.0.0` and add the app computer's LAN IP to `RECORDSHELF_ALLOWED_HOSTS` in `.env`, then restart. Open that IP on port 8787 from your other device. RecordShelf is single-user and has no login, so anyone who can reach it on the network can use it.
