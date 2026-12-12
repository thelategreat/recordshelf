# RecordShelf

Give the albums on your Plex server a place to live. RecordShelf is a small, self-hosted web app for making your own shelves, browsing your music, and picking up an album where you left off.

- **Organize your way.** Search by album or artist and put the same album on as many shelves as you like.
- **Listen in your browser.** Play an album in order or start from a track. RecordShelf remembers your spot for next time.
- **Play on another device.** Send an album to a compatible Plex player and control playback from RecordShelf.

## Get started

You'll need a Plex Media Server with a music library, Python 3.11 or newer, and PostgreSQL. The included Docker Compose file can start PostgreSQL if you have Docker running.

```sh
git clone https://github.com/thelategreat/recordshelf.git
cd recordshelf
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
```

Open `.env` and set `PLEX_URL` to your Plex server's address, including the port. Use its LAN address if Plex runs on another computer, for example `http://192.168.1.10:32400`. Set `PLEX_TOKEN` to a token with access to your music library. You can also set `PLEX_LIBRARY` to the name of a single library to browse. Git ignores `.env`. [How to find your Plex token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/)

```sh
docker compose up -d --wait db
set -a
. ./.env
set +a
.venv/bin/python app.py
```

Open [RecordShelf on port 8787](http://127.0.0.1:8787). RecordShelf creates its tables on startup. To use an existing PostgreSQL server, create an empty database, set `DATABASE_URL`, and skip the Docker command.

## Put on a record

Create a shelf with **+**, then open an album and check the shelves it belongs on. Choose **Play here** or select a track. When you return to the album, **Resume** picks up from the last saved position. Your browser needs to support the track's original audio format.

For a compatible Plex player, open an album, choose **Find Plex players**, then select a device and choose **Play on device**. Discovery and remote controls depend on the device and Plex client version. RecordShelf saves listening progress for browser playback. The receiving player handles progress for device playback. [WiiM's Headless Plexamp setup](https://faq.wiimhome.com/en/support/solutions/articles/72000662094)

## Listen from another room

The app listens only on the computer running it by default. For access from a phone on your home network, set `RECORDSHELF_HOST=0.0.0.0` and put the app computer's LAN IP in `RECORDSHELF_ALLOWED_HOSTS`. Restart and open that IP on port 8787. RecordShelf is single-user and has no login, so use this setting on a trusted home network.

Built with Flask, Python PlexAPI, PostgreSQL, and plain HTML, CSS, and JavaScript.
