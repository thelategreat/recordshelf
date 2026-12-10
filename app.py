import os
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

import psycopg
import requests
from flask import Flask, Response, abort, g, request, send_from_directory, stream_with_context
from plexapi.exceptions import NotFound, PlexApiException, Unauthorized
from plexapi.server import PlexServer
from psycopg.rows import dict_row
from werkzeug.exceptions import HTTPException

ROOT = Path(__file__).resolve().parent
app = Flask(__name__, static_folder=ROOT / "static")
app.config.update(
    MAX_CONTENT_LENGTH=16_384,
    TRUSTED_HOSTS=["localhost", "127.0.0.1", *(
        host.strip() for host in os.environ.get("RECORDSHELF_ALLOWED_HOSTS", "").split(",")
        if host.strip()
    )],
)
catalog_lock = Lock()
catalog = {"expires": 0, "server_id": None, "albums": [], "art": {}}


def database():
    if "db" not in g:
        g.db = psycopg.connect(
            os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=5
        )
    return g.db


@app.teardown_appcontext
def close_database(_error):
    db = g.pop("db", None)
    if db is not None:
        db.close()


@app.before_request
def validate_write():
    if request.method in ("POST", "PUT", "DELETE"):
        origin = request.headers.get("Origin")
        if origin and origin != request.host_url.rstrip("/"):
            return {"error": "Open RecordShelf directly to make changes."}, 403
        if not request.is_json:
            return {"error": "Expected a JSON request."}, 415


@app.errorhandler(HTTPException)
def handle_http(error):
    return {"error": error.description}, error.code


@app.errorhandler(NotFound)
def missing_media(_error):
    return {"error": "Plex can no longer find this item or player."}, 404


@app.errorhandler(Unauthorized)
def plex_auth_error(_error):
    return {"error": "Plex rejected the connection. Check the Plex token."}, 502


@app.errorhandler(PlexApiException)
@app.errorhandler(requests.RequestException)
def plex_error(_error):
    return {"error": "Plex could not complete this request. Check the server or player connection."}, 502


@app.errorhandler(psycopg.Error)
def database_error(_error):
    return {"error": "Could not reach the RecordShelf database."}, 503


def plex():
    if "plex" not in g:
        url = os.environ.get("PLEX_URL", "http://127.0.0.1:32400").rstrip("/")
        token = os.environ.get("PLEX_TOKEN")
        if not token:
            abort(503, description="Set PLEX_TOKEN and PLEX_URL in .env, then restart RecordShelf.")
        g.plex = PlexServer(url, token, timeout=6)
    return g.plex


def item(item_id, item_type):
    media = plex().fetchItem(item_id)
    if media.TYPE != item_type:
        raise NotFound(f"Expected {item_type}")
    return media


def body():
    data = request.get_json()
    if not isinstance(data, dict):
        abort(400, description="Expected a JSON object.")
    return data


@app.get("/")
def home():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/api/albums")
def albums():
    server = plex()
    with catalog_lock:
        if (
            catalog["server_id"] != server.machineIdentifier
            or monotonic() >= catalog["expires"]
            or request.args.get("refresh") == "1"
        ):
            name = os.environ.get("PLEX_LIBRARY")
            sections = [server.library.section(name)] if name else server.library.sections()
            music = [section for section in sections if section.type == "artist"]
            albums = [album for section in music for album in section.searchAlbums()]
            rows = [
                {
                    "id": album.ratingKey,
                    "title": album.title,
                    "artist": album.parentTitle or "Unknown artist",
                    "year": album.year,
                    "art": f"/api/albums/{album.ratingKey}/art" if album.thumb else None,
                }
                for album in albums
            ]
            catalog.update(
                server_id=server.machineIdentifier, expires=monotonic() + 180, albums=rows,
                art={album.ratingKey: album.thumb for album in albums if album.thumb},
            )
        rows = catalog["albums"]
    return {"server": server.friendlyName, "albums": rows}


@app.get("/api/albums/<int:album_id>")
def album_detail(album_id):
    album = item(album_id, "album")
    position = database().execute(
        "SELECT track_id, seconds FROM listening_position WHERE server_id = %s AND album_id = %s",
        (plex().machineIdentifier, album_id),
    ).fetchone()
    tracks = sorted(album.tracks(), key=lambda track: (track.parentIndex or 1, track.index or 0))
    return {
        "tracks": [
            {"id": track.ratingKey, "title": track.title, "number": track.index,
             "disc": track.parentIndex or 1, "duration": track.duration}
            for track in tracks
        ],
        "position": position,
    }


def proxy_media(path, *, audio=False):
    if not path or not path.startswith("/library/") or path.startswith("//"):
        abort(404)
    server_url = os.environ.get("PLEX_URL", "http://127.0.0.1:32400").rstrip("/")
    headers = {"X-Plex-Token": os.environ["PLEX_TOKEN"], "Accept-Encoding": "identity"}
    if audio and request.headers.get("Range"):
        headers["Range"] = request.headers["Range"]
    upstream = requests.get(
        server_url + path, headers=headers, stream=True, allow_redirects=False, timeout=(6, 30)
    )
    if upstream.status_code not in (200, 206, 416):
        status = upstream.status_code
        upstream.close()
        abort(404 if status == 404 else 502, description="Plex could not serve this media.")

    allowed = ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges")
    response_headers = {key: upstream.headers[key] for key in allowed if key in upstream.headers}
    response_headers["Cache-Control"] = "private, no-store" if audio else "private, max-age=3600"

    def chunks():
        with upstream:
            yield from upstream.iter_content(chunk_size=65_536)

    response = Response(stream_with_context(chunks()), upstream.status_code, response_headers)
    response.call_on_close(upstream.close)
    return response


@app.get("/api/albums/<int:album_id>/art")
def artwork(album_id):
    path = catalog["art"].get(album_id)
    if not path:
        path = item(album_id, "album").thumb
    return proxy_media(path)


@app.get("/api/tracks/<int:track_id>/audio")
def audio(track_id):
    track = item(track_id, "track")
    part = next(track.iterParts(), None)
    if part is None:
        abort(404, description="Plex has no audio file for this track.")
    return proxy_media(part.key, audio=True)


@app.get("/api/shelves")
def shelves():
    rows = database().execute(
        """SELECT s.id, s.name, ARRAY(
               SELECT sa.album_id FROM shelf_album sa
               WHERE sa.shelf_id = s.id AND sa.server_id = %s
               ORDER BY sa.added_at, sa.album_id
           ) AS albums
           FROM shelf s ORDER BY lower(s.name), s.id""",
        (plex().machineIdentifier,),
    ).fetchall()
    return {"shelves": rows}


@app.post("/api/shelves")
def create_shelf():
    name = body().get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
        return {"error": "Enter a shelf name between 1 and 80 characters."}, 400
    db = database()
    row = db.execute(
        "INSERT INTO shelf (name) VALUES (%s) ON CONFLICT DO NOTHING RETURNING id, name",
        (name.strip(),),
    ).fetchone()
    db.commit()
    if row is None:
        return {"error": "A shelf already has that name."}, 409
    return row, 201


@app.put("/api/shelves/<int:shelf_id>/albums/<int:album_id>")
def change_membership(shelf_id, album_id):
    included = body().get("included")
    if not isinstance(included, bool):
        return {"error": "Choose whether the album belongs on this shelf."}, 400
    server_id = plex().machineIdentifier
    db = database()
    if db.execute("SELECT id FROM shelf WHERE id = %s", (shelf_id,)).fetchone() is None:
        return {"error": "That shelf no longer exists."}, 404
    if included:
        item(album_id, "album")
        db.execute(
            "INSERT INTO shelf_album (shelf_id, server_id, album_id) VALUES (%s, %s, %s) "
            "ON CONFLICT DO NOTHING",
            (shelf_id, server_id, album_id),
        )
    else:
        db.execute(
            "DELETE FROM shelf_album WHERE shelf_id = %s AND server_id = %s AND album_id = %s",
            (shelf_id, server_id, album_id),
        )
    db.commit()
    return {"included": included}


@app.put("/api/albums/<int:album_id>/position")
def save_position(album_id):
    data = body()
    track_id, seconds = data.get("track_id"), data.get("seconds")
    if type(track_id) is not int or not 0 < track_id < 2**63 or type(seconds) is not int or not 0 <= seconds < 2**31:
        return {"error": "Invalid listening position."}, 400
    server_id = catalog["server_id"] or plex().machineIdentifier
    db = database()
    if data.get("finished") is True:
        db.execute(
            "DELETE FROM listening_position WHERE server_id = %s AND album_id = %s",
            (server_id, album_id),
        )
    else:
        db.execute(
            """INSERT INTO listening_position (server_id, album_id, track_id, seconds)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (server_id, album_id) DO UPDATE
               SET track_id = EXCLUDED.track_id, seconds = EXCLUDED.seconds""",
            (server_id, album_id, track_id, seconds),
        )
    db.commit()
    return {}, 200


def players(server):
    return {
        client.machineIdentifier: client for client in server.clients()
        if client.machineIdentifier and "playback" in (client.protocolCapabilities or [])
    }


@app.get("/api/players")
def list_players():
    return {"players": [{"id": key, "name": client.title} for key, client in players(plex()).items()]}


@app.post("/api/players/<player_id>/play")
def play_on_device(player_id):
    album_id = body().get("album_id")
    if type(album_id) is not int or not 0 < album_id < 2**63:
        return {"error": "Choose an album to play."}, 400
    server = plex()
    client = players(server).get(player_id)
    if client is None:
        raise NotFound("Player is offline")
    album = item(album_id, "album")
    if "playqueues" in client.protocolCapabilities:
        client.createPlayQueue(server, album)
    else:
        queue = server.createPlayQueue(album)
        client.playMedia(queue)
    return {"player": client.title}


@app.post("/api/players/<player_id>/command")
def control_device(player_id):
    command = body().get("command")
    methods = {"pause": "pause", "resume": "play", "next": "skipNext", "previous": "skipPrevious"}
    if not isinstance(command, str) or command not in methods:
        return {"error": "Unsupported playback command."}, 400
    client = players(plex()).get(player_id)
    if client is None:
        raise NotFound("Player is offline")
    getattr(client, methods[command])(mtype="music")
    return {}


if __name__ == "__main__":
    os.environ.setdefault(
        "DATABASE_URL", "postgresql://recordshelf:recordshelf@127.0.0.1:55432/recordshelf"
    )
    plex_url = urlsplit(os.environ.get("PLEX_URL", "http://127.0.0.1:32400"))
    if plex_url.scheme not in ("http", "https") or not plex_url.hostname or (
        plex_url.username or plex_url.password or plex_url.query or plex_url.fragment
        or plex_url.path.rstrip("/")
    ):
        raise SystemExit("PLEX_URL must be a Plex server origin, for example http://192.168.1.10:32400.")
    if plex_url.port is None:
        port = 443 if plex_url.scheme == "https" else 80
        os.environ["PLEX_URL"] = f"{plex_url.scheme}://{plex_url.netloc}:{port}"
    with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=5) as db:
        db.execute((ROOT / "schema.sql").read_text())
    app.run(
        host=os.environ.get("RECORDSHELF_HOST", "127.0.0.1"),
        port=int(os.environ.get("RECORDSHELF_PORT", "8787")),
    )
