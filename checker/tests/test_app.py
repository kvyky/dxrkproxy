import os, sys, unittest
from unittest.mock import MagicMock, patch

import requests

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as module
from app import app, check, check_any, quality


class ProxyCheckerTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()
        module.places.clear()

    def test_all_rows_and_long_text_reach_checker(self):
        rows = [f'192.0.2.1:{port}' for port in range(2000, 3505)]
        rows.append('http://user:' + 'a' * 1500 + '@192.0.2.1:8080')
        with patch('app.check', side_effect=lambda raw, protocol: {'proxy': raw}) as checker:
            response = self.client.post('/check', json={'proxies': rows, 'protocol': 'http'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item['proxy'] for item in response.get_json()], rows)
        self.assertEqual(checker.call_count, len(rows))

    def test_quality_boundaries(self):
        for status, ms, expected in [
            ('Online', 0, 'Bom'),
            ('Online', 1000, 'Bom'),
            ('Online', 1001, 'Médio'),
            ('Online', 3000, 'Médio'),
            ('Online', 3001, 'Ruim'),
            ('Online', None, 'Ruim'),
            ('Offline', None, 'Ruim'),
        ]:
            with self.subTest(status=status, ms=ms):
                self.assertEqual(quality(status, ms), expected)

    def test_success_includes_quality_country_and_latency(self):
        proxy_session = MagicMock()
        proxy_session.__enter__.return_value = proxy_session
        proxy_session.get.return_value.json.return_value = {'ip': '192.0.2.10'}
        geo_session = MagicMock()
        geo_session.__enter__.return_value = geo_session
        geo_session.get.return_value.json.return_value = {
            'success': True, 'country': 'Brazil', 'country_code': 'BR', 'city': 'São Paulo',
        }
        with patch('app.requests.Session', side_effect=[proxy_session, geo_session]), \
                patch('app.time.monotonic', side_effect=[10, 12]):
            result = check('192.0.2.1:8080', 'http')
        self.assertEqual(result, dict(
            proxy='192.0.2.1:8080', status='Online', quality='Médio',
            ip='192.0.2.10', ms=2000, country='Brazil', city='São Paulo', countryCode='BR', protocol='http',
        ))

    def test_geolocation_failure_keeps_online_result(self):
        proxy_session = MagicMock()
        proxy_session.__enter__.return_value = proxy_session
        proxy_session.get.return_value.json.return_value = {'ip': '192.0.2.10'}
        with patch('app.requests.Session', side_effect=[proxy_session, requests.Timeout(), requests.Timeout()]), \
                patch('app.time.monotonic', side_effect=[10, 10.5]):
            result = check('192.0.2.1:8080', 'http')
        self.assertEqual(result['status'], 'Online')
        self.assertEqual(result['quality'], 'Bom')
        self.assertEqual(result['country'], '—')

    def test_unreachable_proxy_is_bad_and_offline(self):
        with patch('app.requests.Session', side_effect=requests.Timeout()):
            result = check('192.0.2.1:8080', 'http')
        self.assertEqual(result['status'], 'Offline')
        self.assertEqual(result['quality'], 'Ruim')
        self.assertIsNone(result['ms'])

    def test_invalid_input_and_origin_are_still_rejected(self):
        for payload in [{'proxies': 'text'}, {'proxies': [123]}, {'protocol': 'invalid'}]:
            with self.subTest(payload=payload):
                self.assertEqual(self.client.post('/check', json=payload).status_code, 400)
        self.assertEqual(self.client.post(
            '/check', json={'proxies': []}, headers={'Origin': 'https://example.com'},
        ).status_code, 403)

    def test_site_origin_is_allowed_and_others_or_other_hosts_are_not(self):
        ok = self.client.options('/check', headers={'Origin': 'https://kvyky.github.io', 'Access-Control-Request-Method': 'POST'})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.headers['Access-Control-Allow-Origin'], 'https://kvyky.github.io')
        self.assertEqual(ok.headers['Access-Control-Allow-Private-Network'], 'true')
        self.assertEqual(self.client.get('/health', headers={'Origin': 'https://kvyky.github.io.evil.com'}).status_code, 403)
        self.assertEqual(self.client.get('/', headers={'Host': 'evil.com:5000'}).status_code, 403)

    def test_auto_finds_protocol_and_stops_on_closed_port(self):
        def fake(raw, protocol):
            return dict(proxy=raw, status='Online' if protocol == 'socks5' else 'Offline', protocol=protocol)
        with patch('app.check', side_effect=fake) as checker, patch('app.port_open', return_value=True):
            self.assertEqual(check_any('192.0.2.1:1080', 'auto')['protocol'], 'socks5')
            self.assertEqual(checker.call_count, 2)
        with patch('app.check') as checker, patch('app.port_open', return_value=False):
            self.assertEqual(check_any('192.0.2.1:1080', 'auto')['status'], 'Offline')
            checker.assert_not_called()

    def test_health_reports_missing_internet(self):
        with patch('app.requests.Session', side_effect=requests.ConnectionError()):
            self.assertFalse(self.client.get('/health').get_json()['internet'])


if __name__ == '__main__':
    unittest.main()
