"""Testador local de proxies. A página "Testar proxies" do site dxrkProxy usa este programa.

Só atende este computador (127.0.0.1) e só aceita pedidos do site dxrkProxy ou da própria página local.
"""
from flask import Flask, request, jsonify, send_from_directory
import requests, time, ipaddress, socket
from urllib.parse import urlsplit, quote
from concurrent.futures import ThreadPoolExecutor

app = Flask(__name__)
SITE_ORIGINS = {'https://kvyky.github.io', 'http://127.0.0.1:4173', 'http://localhost:4173'}
LOCAL_ORIGINS = {'http://127.0.0.1:5000', 'http://localhost:5000'}
PROTOCOLS = ('http', 'https', 'socks4', 'socks5', 'socks5h')
POOL = ThreadPoolExecutor(max_workers=60)
IP_URL = 'https://api.ipify.org?format=json'
places = {}


def quality(status, ms):
    if status != 'Online' or ms is None or ms > 3000:
        return 'Ruim'
    return 'Bom' if ms <= 1000 else 'Médio'


def locate(ip):
    """País e cidade do IP de saída, com uma segunda fonte se a primeira falhar."""
    if ip in places:
        return places[ip]
    place = dict(country='—', city='—', countryCode='')
    try:
        with requests.Session() as s:
            s.trust_env = False
            g = s.get(f'https://ipwho.is/{ip}', timeout=4).json()
            if g.get('success'):
                place = dict(country=g.get('country') or '—', city=g.get('city') or '—', countryCode=g.get('country_code') or '')
    except Exception:
        pass
    if place['country'] == '—':
        try:
            with requests.Session() as s:
                s.trust_env = False
                code = s.get(f'https://api.country.is/{ip}', timeout=4).json().get('country') or ''
                if len(code) == 2 and code.isalpha():
                    place = dict(country=code, city='—', countryCode=code)
        except Exception:
            pass
    if place['country'] != '—':
        places[ip] = place
    return place


def normalize(raw, protocol):
    value = raw.strip()
    if '://' not in value:
        parts = value.split(':')
        if len(parts) == 4 and '@' not in value:
            host, port, user, password = parts
            value = f'{quote(user,safe="")}:{quote(password,safe="")}@{host}:{port}'
        value = protocol + '://' + value
    u = urlsplit(value)
    if u.scheme not in PROTOCOLS or not u.hostname or not u.port or u.path not in ('', '/') or u.query or u.fragment:
        raise ValueError('Formato inválido')
    return value


def check(raw, protocol):
    start = time.monotonic()
    try:
        value = normalize(raw, protocol)
        with requests.Session() as s:
            s.trust_env = False
            r = s.get(IP_URL, proxies={'http': value, 'https': value}, timeout=(5, 8), allow_redirects=False)
            r.raise_for_status()
            ip = str(ipaddress.ip_address(r.json()['ip']))
        ms = round((time.monotonic() - start) * 1000)
        return dict(proxy=raw, status='Online', quality=quality('Online', ms), ip=ip, ms=ms, protocol=urlsplit(value).scheme, **locate(ip))
    except Exception:
        return dict(proxy=raw, status='Offline', quality=quality('Offline', None), ip='—', ms=None, country='—', city='—', countryCode='', protocol='' if protocol == 'auto' else protocol)


def port_open(raw):
    try:
        u = urlsplit(normalize(raw, 'http'))
        socket.create_connection((u.hostname, u.port), timeout=5).close()
        return True
    except Exception:
        return False


def check_any(raw, protocol):
    """No modo automático, descobre o protocolo. Porta fechada encerra logo o teste."""
    if protocol != 'auto' or '://' in raw:
        return check(raw, 'http' if protocol == 'auto' else protocol)
    if port_open(raw):
        for option in ('http', 'socks5', 'socks4'):
            result = check(raw, option)
            if result['status'] == 'Online':
                return result
    return dict(proxy=raw, status='Offline', quality='Ruim', ip='—', ms=None, country='—', city='—', countryCode='', protocol='')


@app.before_request
def guard():
    # O Host evita que outro endereço da internet se passe por este computador.
    if request.host not in ('127.0.0.1:5000', 'localhost:5000', 'localhost'):
        return jsonify(error='Host inválido'), 403
    if request.headers.get('Origin') not in {None, *LOCAL_ORIGINS, *SITE_ORIGINS}:
        return jsonify(error='Origem inválida'), 403


@app.after_request
def cors(response):
    origin = request.headers.get('Origin')
    response.headers['Vary'] = 'Origin'
    if origin in SITE_ORIGINS:
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
        response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
        response.headers['Access-Control-Allow-Private-Network'] = 'true'
    return response


@app.get('/')
def index():
    return send_from_directory('.', 'index.html')


@app.get('/health')
def health():
    """Confirma que a internet deste computador funciona, para não culpar as proxies."""
    try:
        with requests.Session() as s:
            s.trust_env = False
            internet = s.get(IP_URL, timeout=8).ok
    except Exception:
        internet = False
    return jsonify(service='dxrk-checker', version=2, internet=internet)


@app.post('/check')
def run():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error='Entrada inválida'), 400
    rows, protocol = data.get('proxies', []), data.get('protocol', 'http')
    if not isinstance(rows, list) or any(not isinstance(x, str) for x in rows) or protocol not in (*PROTOCOLS, 'auto'):
        return jsonify(error='Entrada inválida'), 400
    return jsonify(list(POOL.map(lambda x: check_any(x, protocol), rows)))


if __name__ == '__main__':
    print('Testador ligado. Deixe esta janela aberta e use a página "Testar proxies" do site.')
    app.run(host='127.0.0.1', port=5000, debug=False, threaded=True)
