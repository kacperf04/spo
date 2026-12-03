from __future__ import annotations

import argparse
import json
import mimetypes
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .examples import check_all_examples, list_examples, load_example
from .models import GraphValidationError, normalize_project
from .spo import adjacency_matrix_csv, apply_spo, apply_until_done, find_matches


PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_ROOT = PROJECT_ROOT / "frontend"
MAX_BODY_BYTES = 5 * 1024 * 1024


class SPORequestHandler(BaseHTTPRequestHandler):
    server_version = "SPOStudio/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[{self.log_date_time_string()}] {format % args}")

    def _send_bytes(
        self,
        body: bytes,
        status: HTTPStatus = HTTPStatus.OK,
        content_type: str = "application/octet-stream",
        headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if headers:
            for key, value in headers.items():
                self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, payload: Any, status: HTTPStatus = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(body, status, "application/json; charset=utf-8")

    def _read_json(self) -> Any:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise GraphValidationError("Nieprawidłowy nagłówek Content-Length.") from exc
        if length <= 0 or length > MAX_BODY_BYTES:
            raise GraphValidationError("Treść żądania jest pusta albo przekracza limit 5 MB.")
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise GraphValidationError("Treść żądania nie jest poprawnym JSON-em.") from exc

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/api/health":
            self._send_json({"status": "ok"})
            return
        if path.startswith("/api/examples"):
            self._handle_examples(path)
            return

        static_paths = {
            "/": FRONTEND_ROOT / "index.html",
            "/index.html": FRONTEND_ROOT / "index.html",
            "/styles.css": FRONTEND_ROOT / "styles.css",
            "/app.js": FRONTEND_ROOT / "app.js",
        }
        file_path = static_paths.get(path)
        if file_path is None or not file_path.is_file():
            self._send_json({"error": "Nie znaleziono zasobu."}, HTTPStatus.NOT_FOUND)
            return
        content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type == "application/javascript":
            content_type += "; charset=utf-8"
        self._send_bytes(file_path.read_bytes(), content_type=content_type)

    def _handle_examples(self, path: str) -> None:
        try:
            if path in ("/api/examples", "/api/examples/"):
                self._send_json({"examples": list_examples()})
            elif path == "/api/examples/check":
                results = check_all_examples()
                self._send_json({"ok": all(item["ok"] for item in results), "results": results})
            else:
                self._send_json(load_example(path.removeprefix("/api/examples/")))
        except GraphValidationError as exc:
            self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            body = self._read_json()
            if not isinstance(body, dict):
                raise GraphValidationError("Treść żądania musi być obiektem JSON.")
            if path == "/api/validate":
                self._send_json(normalize_project(body))
            elif path == "/api/matches":
                result = find_matches(
                    body.get("graph", {}),
                    body.get("left", {}),
                    body.get("limit", 250),
                    trace=bool(body.get("trace", False)),
                )
                self._send_json(result)
            elif path == "/api/apply":
                result = apply_spo(body.get("graph", {}), body.get("rule", {}), body.get("match"))
                self._send_json(result)
            elif path == "/api/run":
                result = apply_until_done(
                    body.get("graph", {}), body.get("productions", []), body.get("maxSteps", 500)
                )
                self._send_json(result)
            elif path == "/api/export/adjacency":
                csv_text = adjacency_matrix_csv(body.get("graph", {}))
                self._send_bytes(
                    ("\ufeff" + csv_text).encode("utf-8"),
                    content_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="macierz-powiazan.csv"'},
                )
            else:
                self._send_json({"error": "Nie znaleziono endpointu."}, HTTPStatus.NOT_FOUND)
        except GraphValidationError as exc:
            self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except (KeyError, TypeError, ValueError) as exc:
            self._send_json({"error": f"Nieprawidłowe dane: {exc}"}, HTTPStatus.BAD_REQUEST)


def main() -> None:
    parser = argparse.ArgumentParser(description="Edytor SPO i transformacje grafowe")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8000, type=int)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), SPORequestHandler)
    print(f"Edytor SPO działa pod adresem http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nZatrzymywanie serwera…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
