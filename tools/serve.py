"""Lokaler Entwicklungsserver ohne Browser-Cache. Aufruf: python3 tools/serve.py [port]"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
root = Path(__file__).resolve().parent.parent
ThreadingHTTPServer(('0.0.0.0', port), partial(NoCache, directory=str(root))).serve_forever()
