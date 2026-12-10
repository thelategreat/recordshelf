CREATE TABLE IF NOT EXISTS shelf (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80)
);
CREATE UNIQUE INDEX IF NOT EXISTS shelf_name_unique ON shelf (lower(name));

CREATE TABLE IF NOT EXISTS shelf_album (
    shelf_id bigint NOT NULL REFERENCES shelf (id) ON DELETE CASCADE,
    server_id text NOT NULL,
    album_id bigint NOT NULL,
    added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (shelf_id, server_id, album_id)
);

CREATE TABLE IF NOT EXISTS listening_position (
    server_id text NOT NULL,
    album_id bigint NOT NULL,
    track_id bigint NOT NULL,
    seconds integer NOT NULL CHECK (seconds >= 0),
    PRIMARY KEY (server_id, album_id)
);
