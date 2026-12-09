"""Build the public M6 dashboard payload from the local live M6 data."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


def _source_file(url: str, source_root: Path) -> Path | None:
    if not isinstance(url, str) or not url.startswith('/media?'):
        return None
    raw = parse_qs(urlsplit(url).query).get('path', [None])[0]
    if not raw:
        return None
    path = Path(raw).resolve()
    return path if path.is_relative_to(source_root.resolve()) and path.is_file() else None


def _write_if_changed(path: Path, content: bytes) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == content:
        return False
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_bytes(content)
    tmp.replace(path)
    return True


def _clean(value):
    if isinstance(value, dict):
        return {key: _clean(item) for key, item in value.items()
                if key not in {'source_workbook', 'source_path', 'local_path', 'folder', 'prompt_id'}}
    if isinstance(value, list):
        return [_clean(item) for item in value]
    if isinstance(value, str) and (value.startswith('/media?') or value.startswith('/Users/') or value.startswith('file:///')):
        return ''
    return value


def build_dashboard(source_root: Path, repo: Path) -> bool:
    module = source_root / 'LSL-M6/interface/serve_interface_node.js'
    node = shutil.which('node') or next((str(path) for path in
        (Path('/usr/local/bin/node'), Path('/opt/homebrew/bin/node')) if path.is_file()), None)
    if node is None:
        raise RuntimeError('Node.js is required to build the public M6 dashboard')
    result = subprocess.run([node, '-e',
        "const m=require(process.argv[1]); process.stdout.write(JSON.stringify(m.buildPayload('live')));",
        str(module)], capture_output=True, text=True, check=True)
    data = _clean(json.loads(result.stdout))
    data['pipeline'] = None  # Internal paths and watcher diagnostics stay on the exhibition computer.
    data['source'] = 'live'
    data['available_sources'] = {'archive': 0, 'live': len(data['participants'])}
    dashboard = repo / 'dashboard'
    assets = dashboard / 'assets'
    assets.mkdir(parents=True, exist_ok=True)
    changed = False
    for planet in data['planets']:
        planet_id = planet['planet_id']
        original = json.loads(result.stdout)['planets']
        original_planet = next(item for item in original if item['planet_id'] == planet_id)
        source = _source_file(original_planet.get('surface_url') or original_planet.get('material_url'), source_root)
        target = assets / f'{planet_id}.jpg'
        if source and (not target.exists() or target.stat().st_mtime < source.stat().st_mtime):
            temporary = assets / f'{planet_id}.tmp.jpg'
            subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '78',
                            '-Z', '1400', str(source), '--out', str(temporary)],
                           check=True, capture_output=True)
            temporary.replace(target)
            changed = True
        image_url = f'assets/{planet_id}.jpg' if target.is_file() else ''
        planet['surface_url'] = image_url
        planet['material_url'] = image_url
        planet['latest_poster_url'] = image_url
        planet['image_urls'] = [image_url] if image_url else []
        planet['audio_urls'] = []
        planet['heatmap_urls'] = []
    for participant in data['participants']:
        card = participant['participant_id']
        poster = repo / 'posters' / f'{card}.jpg'
        pom = repo / 'pom' / f'{card}.png'
        participant['poster_url'] = f'../posters/{card}.jpg' if poster.is_file() else ''
        participant['poster_preview_url'] = f'assets/{participant["winner"]}.jpg'
        participant['personal_pom_url'] = f'../pom/{card}.png' if pom.is_file() else ''
        participant['earth_memory_image_url'] = f'assets/{participant["winner"]}.jpg'
    payload = (json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n').encode()
    changed |= _write_if_changed(dashboard / 'payload.json', payload)
    return changed
