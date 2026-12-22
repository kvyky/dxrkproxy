"""Classifica listas locais por país usando a base pública IPtoASN, sem conectar aos proxies."""
from __future__ import annotations

import argparse
import bisect
import csv
import gzip
import ipaddress
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DATABASE_URL = 'https://iptoasn.com/data/ip2country-v4-u32.tsv.gz'


def prepare(sources, output):
    output.mkdir(parents=True, exist_ok=True)
    database = output / 'ip2country-v4-u32.tsv.gz'
    if not database.exists():
        with urlopen(Request(DATABASE_URL, headers={'User-Agent': 'dxrkProxy/1.0'}), timeout=45) as response:
            database.write_bytes(response.read())
    entries = {}
    source_counts = Counter()
    duplicates = 0
    for protocol, filename in sources:
        for number, line in enumerate(Path(filename).read_text(encoding='utf-8-sig').splitlines(), 1):
            if not line.strip() or line.lstrip().startswith('#'):
                continue
            url = urlsplit(line.strip() if '://' in line else protocol + '://' + line.strip())
            if url.scheme != protocol or url.username or url.password or url.path not in ('', '/') or url.query or url.fragment:
                raise ValueError(f'{filename}, linha {number}: formato inválido.')
            address = ipaddress.IPv4Address(url.hostname)
            if not address.is_global or not url.port or not 1 <= url.port <= 65535:
                raise ValueError(f'{filename}, linha {number}: IP público/porta inválidos.')
            source_counts[protocol] += 1
            key = f'{address}:{url.port}'
            if key in entries:
                duplicates += 1
                continue
            entries[key] = {'ip': str(address), 'port': url.port, 'protocol': protocol, 'countryCode': 'ZZ', 'country': 'Não identificado', 'status': 'disponivel', 'nick': '', 'assignedAt': '', 'requestId': '', 'requestQuantity': 0}
    targets = sorted({int(ipaddress.IPv4Address(proxy['ip'])) for proxy in entries.values()})
    located = {}
    with gzip.open(database, 'rt', encoding='utf-8') as table:
        for line in table:
            start, end, code = line.rstrip('\n').split('\t')[:3]
            lower = bisect.bisect_left(targets, int(start))
            upper = bisect.bisect_right(targets, int(end))
            if code not in ('None', 'ZZ', ''):
                for target in targets[lower:upper]:
                    located[target] = code
    codes = set(located.values())
    # Nomes oficiais de exibição em português, gerados pelo Intl do Node neste projeto.
    import subprocess
    result = subprocess.run(['node', '-e', "const names=new Intl.DisplayNames(['pt-BR'],{type:'region',style:'short'});process.stdout.write(JSON.stringify(Object.fromEntries(JSON.parse(process.argv[1]).map(code=>[code,names.of(code)]))));", json.dumps(sorted(codes))], check=True, capture_output=True, encoding='utf-8')
    names = json.loads(result.stdout)
    names['US'] = 'Estados Unidos'
    for proxy in entries.values():
        code = located.get(int(ipaddress.IPv4Address(proxy['ip'])), 'ZZ')
        proxy['countryCode'] = code
        proxy['country'] = names.get(code, 'Não identificado')
    proxies = sorted(entries.values(), key=lambda proxy: (proxy['country'], proxy['protocol'], int(ipaddress.IPv4Address(proxy['ip'])), proxy['port']))
    inventory_file = output / 'inventory.json'
    existing = json.loads(inventory_file.read_text(encoding='utf-8')) if inventory_file.exists() else []
    existing_keys = {f"{proxy['ip']}:{proxy['port']}" for proxy in existing}
    # Preparar as listas novamente não devolve nem altera proxies já reservados.
    inventory = existing + [proxy for proxy in proxies if f"{proxy['ip']}:{proxy['port']}" not in existing_keys]
    temporary = output / 'inventory-preparing.tmp'
    temporary.write_text(json.dumps(inventory, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(inventory_file)
    counts = {}
    for proxy in proxies:
        values = counts.setdefault(proxy['country'], {'country': proxy['country'], 'countryCode': proxy['countryCode'], 'http': 0, 'socks4': 0, 'total': 0})
        values[proxy['protocol']] += 1
        values['total'] += 1
    rows = sorted(counts.values(), key=lambda row: (-row['total'], row['country']))
    report = {'generatedAt': datetime.now(timezone.utc).isoformat(), 'countrySource': DATABASE_URL, 'countryMeaning': 'País atribuído à faixa de IP pela base IPtoASN; não verifica localização física nem conectividade.', 'sourceLines': dict(source_counts), 'duplicatesIgnored': duplicates, 'total': len(proxies), 'countries': rows}
    (output / 'import-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    with (output / 'resumo-por-pais.csv').open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.writer(file, delimiter=';')
        writer.writerow(['País', 'HTTP', 'SOCKS4', 'Total'])
        writer.writerows([row['country'], row['http'], row['socks4'], row['total']] for row in rows)
    grouped = output / 'por-pais'
    grouped.mkdir(exist_ok=True)
    for row in rows:
        lines = [f"{proxy['protocol']}://{proxy['ip']}:{proxy['port']}:{proxy['country']}" for proxy in proxies if proxy['country'] == row['country']]
        (grouped / (row['countryCode'] + '.txt')).write_text('\n'.join(lines) + '\n', encoding='utf-8')
    for protocol in ('http', 'socks4'):
        lines = [f"{proxy['protocol']}://{proxy['ip']}:{proxy['port']}:{proxy['country']}" for proxy in proxies if proxy['protocol'] == protocol]
        (output / ('importar-' + protocol + '.txt')).write_text('\n'.join(lines) + '\n', encoding='utf-8')
    markdown = ['# Estoque importado — dxrkProxy', '', f'**{len(proxies)} proxies únicos**, {duplicates} duplicados ignorados.', '', '| País | HTTP | SOCKS4 | Total |', '| --- | ---: | ---: | ---: |']
    markdown.extend(f"| {row['country']} | {row['http']} | {row['socks4']} | {row['total']} |" for row in rows)
    markdown.extend(['', f"Fonte dos países: [IPtoASN]({DATABASE_URL}). A contagem é exata para os arquivos importados; o país é a classificação da base, sem teste de localização ou conexão."])
    (output / 'RESUMO.md').write_text('\n'.join(markdown) + '\n', encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--http', required=True, type=Path)
    parser.add_argument('--socks4', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'private')
    args = parser.parse_args()
    prepare([('http', args.http), ('socks4', args.socks4)], args.output)
