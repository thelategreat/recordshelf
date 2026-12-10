const byId = (id) => document.getElementById(id)
const audio = byId('audio')
const albumDialog = byId('album-dialog')
const shelfDialog = byId('shelf-dialog')
const state = {
  albums: [], shelves: [], shelfId: null, limit: 60, album: null, details: null,
  playing: null, remote: null, deviceRequest: 0,
}
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'RecordShelf could not complete this request.')
  return data
}

function write(path, method, data, options = {}) {
  return api(path, { method, body: JSON.stringify(data), ...options })
}

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function status(id, text = '') {
  byId(id).textContent = text
}

function time(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0))
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0')
}

function selectShelf(id) {
  state.shelfId = id
  state.limit = 60
  const sort = byId('sort')
  sort.querySelector('[value=shelf]').hidden = id === null
  sort.value = id === null ? 'artist' : 'shelf'
  renderShelves()
  renderLibrary()
}

function renderShelves() {
  const library = byId('library')
  library.classList.toggle('active', state.shelfId === null)
  library.setAttribute('aria-pressed', String(state.shelfId === null))
  byId('shelves').replaceChildren(...state.shelves.map((shelf) => {
    const active = shelf.id === state.shelfId
    const button = element('button', shelf.name, active ? 'nav-item active' : 'nav-item')
    button.setAttribute('aria-pressed', String(active))
    button.addEventListener('click', () => selectShelf(shelf.id))
    return button
  }))
}

function albumCard(album) {
  const button = element('button', undefined, 'album-card')
  const cover = element('span', undefined, 'cover')
  cover.setAttribute('aria-hidden', 'true')
  if (album.art) {
    const image = element('img')
    image.alt = ''
    image.loading = 'lazy'
    image.addEventListener('error', () => image.remove())
    image.src = album.art
    cover.append(image)
  }
  button.append(cover, element('strong', album.title), element('small', album.artist))
  button.addEventListener('click', () => openAlbum(album))
  return button
}

function renderLibrary() {
  const shelf = state.shelves.find(({ id }) => id === state.shelfId)
  const shelfOrder = new Map(shelf?.albums.map((id, index) => [id, index]))
  const query = byId('search').value.trim().toLocaleLowerCase()
  const albums = state.albums.filter((album) =>
    (!shelf || shelfOrder.has(album.id)) &&
    (album.title + ' ' + album.artist).toLocaleLowerCase().includes(query)
  )
  const sort = byId('sort').value
  albums.sort((a, b) => {
    if (sort === 'year') return (b.year || 0) - (a.year || 0) || collator.compare(a.title, b.title)
    if (sort === 'title') return collator.compare(a.title, b.title)
    if (sort === 'shelf') return shelfOrder.get(a.id) - shelfOrder.get(b.id)
    return collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title)
  })
  status('view-title', shelf?.name || 'All albums')
  status('count', albums.length.toLocaleString() + (albums.length === 1 ? ' album' : ' albums'))
  byId('albums').replaceChildren(...albums.slice(0, state.limit).map(albumCard))
  byId('more').hidden = albums.length <= state.limit
  if (!albums.length && state.loaded) {
    status('status', query ? 'No albums match your search.' : shelf ? 'This shelf is empty.' : 'No albums found in your Plex music libraries.')
  } else if (state.loaded) {
    status('status')
  }
}

async function loadLibrary(refresh = false) {
  const button = byId('refresh')
  button.disabled = true
  status('status', 'Loading albums…')
  try {
    const [{ albums, server }, { shelves }] = await Promise.all([
      api('/api/albums' + (refresh ? '?refresh=1' : '')), api('/api/shelves'),
    ])
    state.albums = albums
    state.shelves = shelves
    state.loaded = true
    status('server', server)
    renderShelves()
    renderLibrary()
  } catch (error) {
    status('status', error.message)
    if (!state.loaded) status('server', 'Plex library unavailable')
  } finally {
    button.disabled = false
  }
}

function renderMemberships(album) {
  const list = byId('memberships')
  list.replaceChildren(...state.shelves.map((shelf) => {
    const label = element('label')
    const checkbox = element('input')
    checkbox.type = 'checkbox'
    checkbox.checked = shelf.albums.includes(album.id)
    checkbox.addEventListener('change', async () => {
      const included = checkbox.checked
      checkbox.disabled = true
      try {
        await write('/api/shelves/' + shelf.id + '/albums/' + album.id, 'PUT', { included })
        shelf.albums = included ? [...shelf.albums, album.id] : shelf.albums.filter((id) => id !== album.id)
        renderLibrary()
      } catch (error) {
        checkbox.checked = !included
        if (state.album === album) status('album-status', error.message)
      } finally {
        checkbox.disabled = false
      }
    })
    label.append(checkbox, document.createTextNode(shelf.name))
    return label
  }))
  if (!list.childElementCount) list.append(element('p', 'Create a shelf to organize this album.', 'status'))
}

async function openAlbum(album) {
  state.album = album
  state.details = null
  state.deviceRequest++
  status('album-title', album.title)
  status('album-artist', [album.artist, album.year].filter(Boolean).join(' · '))
  status('album-status', 'Loading tracks…')
  byId('device-picker').hidden = true
  byId('find-players').disabled = false
  byId('play-device').disabled = false
  byId('play-here').disabled = true
  byId('resume').hidden = true
  byId('tracks').replaceChildren()
  renderMemberships(album)
  albumDialog.showModal()
  try {
    const details = await api('/api/albums/' + album.id)
    if (state.album !== album) return
    state.details = details
    const tracks = details.tracks
    const resumeIndex = tracks.findIndex((track) => track.id === details.position?.track_id)
    const resume = byId('resume')
    resume.hidden = resumeIndex < 0
    if (resumeIndex >= 0) {
      resume.textContent = 'Resume · ' + time(details.position.seconds)
      resume.onclick = () => startLocal(album, tracks, resumeIndex, details.position.seconds)
    }
    const playHere = byId('play-here')
    playHere.disabled = !tracks.length
    playHere.onclick = () => startLocal(album, tracks, 0)
    const multiDisc = tracks.some(({ disc }) => disc > 1)
    byId('tracks').replaceChildren(...tracks.map((track, index) => {
      const li = element('li')
      const button = element('button')
      const number = track.number ?? index + 1
      button.append(
        element('span', multiDisc ? track.disc + '.' + number : String(number)),
        element('span', track.title),
        element('span', time(track.duration / 1000)),
      )
      button.addEventListener('click', () => startLocal(album, tracks, index))
      li.append(button)
      return li
    }))
    if (!byId('device-picker').hidden || byId('album-status').textContent !== 'Loading tracks…') return
    status('album-status', tracks.length ? '' : 'This album has no playable tracks.')
  } catch (error) {
    if (state.album === album) status('album-status', error.message)
  }
}

let positionWrites = Promise.resolve()
function savePosition(finished = false) {
  const playing = state.playing
  if (!playing || audio.readyState < 1) return
  const seconds = Math.floor(audio.currentTime)
  if (!finished && seconds === playing.lastSaved) return
  const previous = playing.lastSaved
  playing.lastSaved = seconds
  const data = { track_id: playing.tracks[playing.index].id, seconds, finished }
  positionWrites = positionWrites.then(() =>
    write('/api/albums/' + playing.album.id + '/position', 'PUT', data, { keepalive: true })
  ).catch(() => {
    if (playing.lastSaved === seconds) playing.lastSaved = previous
  })
}

function startLocal(album, tracks, index, seconds = 0, savePrevious = true) {
  if (!tracks[index]) return
  if (savePrevious) savePosition()
  state.remote = null
  state.playing = { album, tracks, index, lastSaved: null }
  const track = tracks[index]
  audio.src = '/api/tracks/' + track.id + '/audio'
  if (seconds > 0) audio.currentTime = seconds
  status('now-title', track.title)
  status('now-context', album.artist + ' · ' + album.title)
  byId('local-controls').hidden = false
  byId('remote-controls').hidden = true
  byId('player').hidden = false
  byId('previous').disabled = index === 0
  byId('next').disabled = index === tracks.length - 1
  if (albumDialog.open) albumDialog.close()
  audio.play().catch((error) => {
    if (error.name !== 'AbortError') status('now-context', 'Couldn’t play this track. Try the audio play button or a Plex player.')
  })
}

function moveTrack(change, savePrevious) {
  if (state.playing) {
    const { album, tracks, index } = state.playing
    startLocal(album, tracks, index + change, 0, savePrevious)
  }
}

async function findPlayers() {
  const token = ++state.deviceRequest
  const button = byId('find-players')
  button.disabled = true
  byId('device-picker').hidden = true
  status('album-status', 'Looking for Plex players…')
  try {
    const { players } = await api('/api/players')
    if (token !== state.deviceRequest) return
    byId('devices').replaceChildren(...players.map((player) => new Option(player.name, player.id)))
    byId('device-picker').hidden = !players.length
    status('album-status', players.length ? '' : 'No Plex players found. Open Plexamp or enable remote control on your player and try again.')
  } catch (error) {
    if (token === state.deviceRequest) status('album-status', error.message)
  } finally {
    if (token === state.deviceRequest) button.disabled = false
  }
}

async function playOnDevice() {
  const id = byId('devices').value
  const album = state.album
  const button = byId('play-device')
  button.disabled = true
  status('album-status', 'Sending album to Plex player…')
  try {
    const { player } = await write('/api/players/' + encodeURIComponent(id) + '/play', 'POST', { album_id: album.id })
    savePosition()
    state.playing = null
    audio.pause()
    state.remote = { id, player }
    byId('local-controls').hidden = true
    byId('remote-controls').hidden = false
    byId('player').hidden = false
    status('now-title', album.title)
    status('now-context', 'Sent to ' + player)
    if (state.album === album && albumDialog.open) albumDialog.close()
  } catch (error) {
    if (state.album === album) status('album-status', error.message)
  } finally {
    button.disabled = false
  }
}

byId('library').addEventListener('click', () => selectShelf(null))
byId('refresh').addEventListener('click', () => loadLibrary(true))
for (const id of ['search', 'sort']) {
  byId(id).addEventListener('input', () => {
    state.limit = 60
    renderLibrary()
  })
}
byId('more').addEventListener('click', () => {
  state.limit += 60
  renderLibrary()
})
byId('new-shelf').addEventListener('click', () => {
  byId('shelf-form').reset()
  status('shelf-error')
  shelfDialog.showModal()
})
byId('shelf-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  button.disabled = true
  try {
    const shelf = await write('/api/shelves', 'POST', { name: byId('shelf-name').value })
    state.shelves.push({ ...shelf, albums: [] })
    state.shelves.sort((a, b) => collator.compare(a.name, b.name))
    shelfDialog.close()
    selectShelf(shelf.id)
  } catch (error) {
    status('shelf-error', error.message)
  } finally {
    button.disabled = false
  }
})
document.querySelectorAll('[data-close]').forEach((button) => {
  button.addEventListener('click', () => byId(button.dataset.close).close())
})
byId('find-players').addEventListener('click', findPlayers)
byId('play-device').addEventListener('click', playOnDevice)
byId('remote-controls').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-command]')
  const remote = state.remote
  if (!button || !remote) return
  button.disabled = true
  try {
    await write('/api/players/' + encodeURIComponent(remote.id) + '/command', 'POST', { command: button.dataset.command })
    if (state.remote === remote) status('now-context', 'Sent to ' + remote.player)
  } catch (error) {
    if (state.remote === remote) status('now-context', error.message)
  } finally {
    button.disabled = false
  }
})
byId('previous').addEventListener('click', () => moveTrack(-1, true))
byId('next').addEventListener('click', () => moveTrack(1, true))
audio.addEventListener('timeupdate', () => {
  if (state.playing && audio.currentTime >= (state.playing.lastSaved ?? 0) + 5) savePosition()
})
audio.addEventListener('pause', () => {
  if (!audio.ended) savePosition()
})
audio.addEventListener('seeked', () => savePosition())
audio.addEventListener('ended', () => {
  if (!state.playing) return
  if (state.playing.index === state.playing.tracks.length - 1) {
    savePosition(true)
  } else {
    moveTrack(1, false)
  }
})
window.addEventListener('pagehide', () => {
  if (!audio.ended) savePosition()
})
loadLibrary()
