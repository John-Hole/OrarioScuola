import json
import threading
import time
import requests
from http.server import HTTPServer
import sys
from pathlib import Path

# Add scripts directory
sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
from server import TimetableRequestHandler

def run_test():
    port = 8899
    server = HTTPServer(("127.0.0.1", port), TimetableRequestHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.5)

    base_url = f"http://127.0.0.1:{port}"
    print(f"Testing server on {base_url}...")

    # Test static volta_classes.json (match actual repository catalog dynamically)
    expected_classes_path = Path(__file__).parent.parent / "public" / "data" / "volta_classes.json"
    expected_classes = json.loads(expected_classes_path.read_text(encoding="utf-8"))
    res_classes = requests.get(f"{base_url}/data/volta_classes.json")
    assert res_classes.status_code == 200, f"Expected 200, got {res_classes.status_code}"
    classes_data = res_classes.json()
    assert len(classes_data) == len(expected_classes), f"Expected {len(expected_classes)} classes, got {len(classes_data)}"
    assert len(classes_data) >= 80, f"Expected at least 80 Volta classes, got {len(classes_data)}"
    print(f"[OK] data/volta_classes.json correctly served with {len(classes_data)} classes")

    # Test GET /api/widget live endpoint
    res_widget = requests.get(f"{base_url}/api/widget", timeout=10)
    assert res_widget.status_code == 200, f"Expected 200 for /api/widget, got {res_widget.status_code}: {res_widget.text}"
    widget_data = res_widget.json()
    for key in ("status", "badge", "title", "subtitle", "flight_visible", "updated_at"):
        assert key in widget_data, f"Missing '{key}' in /api/widget response"
    print(f"[OK] /api/widget correctly served: status={widget_data['status']} badge={widget_data['badge']}")

    # Test static timetable.json (4 BINF)
    res_tt = requests.get(f"{base_url}/data/timetable.json")
    assert res_tt.status_code == 200
    tt_data = res_tt.json()
    assert tt_data.get("classe") == "4 BINF"
    print("[OK] data/timetable.json correctly served with 4 BINF timetable")

    # Test POST /api/extract with deterministic imageBase64 (or live imageUrl if RUN_LIVE_EXTRACT=1)
    import base64
    import os
    from unittest.mock import patch
    sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
    import sync_timetable

    try:
        if os.environ.get("RUN_LIVE_EXTRACT") == "1":
            sample_url = "https://cspace.spaggiari.eu/pub/PGIT0005/orario/classi/edc0000026p00001s3fffffffffffffff_4_ainf_ac.png"
            payload = {"imageUrl": sample_url, "targetClass": "4 AINF"}
            res_extract = requests.post(f"{base_url}/api/extract", json=payload, timeout=60)
        else:
            tiny_png_b64 = base64.b64encode(
                b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
                b"\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
            ).decode("ascii")
            payload = {"imageBase64": tiny_png_b64, "targetClass": "4 AINF"}
            mock_gemini_raw = {
                "classe": "4 AINF",
                "stato_orario": "Orario provvisorio",
                "data_decorrenza": "dal 16 novembre 2026",
                "giorni": [{
                    "giorno": "lunedi",
                    "lezioni": [
                        {"ora": 3, "inizio": "09:58", "fine": "11:42", "materia": "TPSIT LAB.", "docenti": ["ROSSI M."], "aula": "B045 - P.T. EST", "is_lab": True}
                    ]
                }]
            }
            with patch.dict(os.environ, {"GEMINI_API_KEY": "test-dummy-key"}), patch.object(
                sync_timetable, "extract_timetable_with_gemini", return_value=mock_gemini_raw
            ):
                res_extract = requests.post(f"{base_url}/api/extract", json=payload, timeout=15)

        assert res_extract.status_code == 200, f"Extract failed with {res_extract.status_code}: {res_extract.text}"
        extract_json = res_extract.json()
        assert extract_json.get("success") is True, f"Extract did not succeed: {extract_json}"
        extracted_tt = extract_json.get("timetable")
        assert extracted_tt is not None, "Missing timetable in response"
        assert "giorni" in extracted_tt, "Missing giorni in timetable"
        if os.environ.get("RUN_LIVE_EXTRACT") != "1":
            assert extracted_tt["giorni"][0]["giorno"] == "Lunedì", "Server extract must canonicalize weekday name"
            assert len(extracted_tt["giorni"][0]["lezioni"]) == 2, "Server extract must split multi-hour slot"
            assert extracted_tt["giorni"][0]["lezioni"][0]["aula"] == "B 045"
        print(f"[OK] /api/extract successfully processed {payload['targetClass']}!")
    finally:
        cache_dir = Path(__file__).parent.parent / "scripts" / ".cache"
        for leftover in cache_dir.glob("extract_temp_*"):
            try:
                leftover.unlink()
            except OSError:
                pass
        server.shutdown()
    print("All server tests passed!")

if __name__ == "__main__":
    run_test()
