"""
Test di verifica per le logiche temporali e la generazione del feed widget Galaxy S24.
Allineato all'orario provvisorio ufficiale della 4 BINF dal 14 Settembre 2026.
"""

import unittest
from datetime import datetime
import sys
from pathlib import Path

# Aggiungi scripts al sys.path
sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

from sync_timetable import (
    get_sample_mock_data,
    compute_widget_payload,
    TimetableSchema,
    normalize_timetable_multihour_slots,
    canonicalize_italian_day,
    reconcile_timetables,
    download_image_with_status,
    extract_with_fallback,
    extract_timetable_with_gemini,
    get_existing_real_timetable,
)

class TestTimetableEngine(unittest.TestCase):
    def setUp(self):
        self.mock_data = get_sample_mock_data("4 BINF")

    def test_pydantic_schema_validation(self):
        """Verifica che la struttura dei dati sia conforme allo schema Pydantic di Gemini"""
        schema_obj = TimetableSchema(**self.mock_data)
        self.assertEqual(schema_obj.classe, "4 BINF")
        self.assertTrue(len(schema_obj.giorni) >= 5)

    def test_state_in_class(self):
        """Lunedì alle 08:30 -> Lezione in corso (SISTEMI E RETI LAB)"""
        # 2026-09-14 era Lunedì
        sim_dt = datetime(2026, 9, 14, 8, 30)
        res = compute_widget_payload(self.mock_data, sim_dt)
        
        self.assertEqual(res["status"], "IN_CLASS")
        self.assertEqual(res["badge"], "IN CORSO")
        self.assertIn("SISTEMI E RETI", res["title"])
        self.assertIn("B 010", res["room"])
        self.assertIn("24 min", res["time_left"])

    def test_state_break(self):
        """Lunedì alle 09:52 -> Ricreazione / Intervallo (tra slot 2 fine 09:48 e slot 3 inizio 09:58)"""
        sim_dt = datetime(2026, 9, 14, 9, 52)
        res = compute_widget_payload(self.mock_data, sim_dt)
        
        self.assertEqual(res["status"], "BREAK")
        self.assertEqual(res["badge"], "RICREAZIONE")
        self.assertIn("INFORMATICA", res["subtitle"])
        self.assertIn("C 170", res["room"])

    def test_state_cambio_ora(self):
        """Lunedì alle 08:56 -> Cambio d'ora ordinario (tra slot 1 fine 08:54 e slot 2 inizio 08:58)"""
        sim_dt = datetime(2026, 9, 14, 8, 56)
        res = compute_widget_payload(self.mock_data, sim_dt)
        
        self.assertEqual(res["status"], "BREAK")
        self.assertEqual(res["badge"], "CAMBIO ORA")
        self.assertIn("SISTEMI E RETI", res["title"])

    def test_state_after_school(self):
        """Lunedì alle 12:15 -> Giornata terminata alle 11:42, anteprima Martedì prima ora"""
        sim_dt = datetime(2026, 9, 14, 12, 15)
        res = compute_widget_payload(self.mock_data, sim_dt)
        
        self.assertEqual(res["status"], "FINISHED")
        self.assertEqual(res["badge"], "FINITO")
        self.assertIn("Domani", res["subtitle"])
        self.assertIn("ITALIANO", res["subtitle"])

    def test_state_weekend(self):
        """Domenica alle 11:00 -> Weekend, anteprima Lunedì prima ora"""
        sim_dt = datetime(2026, 9, 20, 11, 0)
        res = compute_widget_payload(self.mock_data, sim_dt)
        
        self.assertEqual(res["status"], "WEEKEND")
        self.assertEqual(res["badge"], "WEEKEND")
        self.assertIn("Lunedì ore 08:00", res["subtitle"])

    def test_reconcile_identical_scans(self):
        """Due scansioni identiche producono un consenso del 100% con stato CONFIRMED"""
        from sync_timetable import reconcile_timetables
        pass1 = get_sample_mock_data("4 BINF")
        pass2 = get_sample_mock_data("4 BINF")

        reconciled = reconcile_timetables(pass1, pass2, "gemini-3.8-flash", "gemini-3.8-flash")
        v = reconciled.get("verification", {})
        self.assertTrue(v.get("verified"))
        self.assertEqual(v.get("scan_mode"), "double")
        self.assertEqual(v.get("consensus"), 1.0)
        self.assertEqual(v.get("status"), "CONFIRMED")

    def test_reconcile_with_minor_differences(self):
        """Due scansioni con piccole discrepanze (es. spazi aula) vengono riconciliate correttamente"""
        from sync_timetable import reconcile_timetables
        import copy
        pass1 = get_sample_mock_data("4 BINF")
        pass2 = copy.deepcopy(pass1)
        # Modifica aula con spazio differente
        pass2["giorni"][0]["lezioni"][0]["aula"] = "B010"

        reconciled = reconcile_timetables(pass1, pass2, "gemini-3.8-flash", "gemini-3.5-flash-lite")
        v = reconciled.get("verification", {})
        self.assertTrue(v.get("verified"))
        self.assertEqual(v.get("scan_mode"), "double")
        self.assertGreaterEqual(v.get("consensus"), 0.95)

    def test_six_hour_schedule_widget_and_breaks(self):
        """Verifica la compatibilità completa con orario a 6 ore e doppia ricreazione (09:48-09:58 e 11:42-11:52)"""
        six_hour_timetable = {
            "classe": "3 CINF",
            "giorni": [
                {
                    "giorno": "Lunedì",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "INGLESE", "aula": "B 040"},
                        {"ora": 2, "inizio": "08:58", "fine": "09:48", "materia": "INFORMATICA", "aula": "C 160"},
                        {"ora": 3, "inizio": "09:58", "fine": "10:48", "materia": "INFORMATICA LAB", "aula": "C 170"},
                        {"ora": 4, "inizio": "10:52", "fine": "11:42", "materia": "TPSIT LAB", "aula": "B 045"},
                        {"ora": 5, "inizio": "11:52", "fine": "12:42", "materia": "TPSIT", "aula": "B 040"},
                        {"ora": 6, "inizio": "12:46", "fine": "13:36", "materia": "TELECOMUNICAZIONI", "aula": "B 040"}
                    ]
                }
            ]
        }

        # 1. Durante la 2ª ricreazione (11:45)
        dt_break2 = datetime(2026, 9, 14, 11, 45)
        res_b2 = compute_widget_payload(six_hour_timetable, dt_break2)
        self.assertEqual(res_b2["status"], "BREAK")
        self.assertEqual(res_b2["badge"], "RICREAZIONE")
        self.assertIn("TPSIT", res_b2["subtitle"])

        # 2. Durante la 6ª ora (13:00)
        dt_h6 = datetime(2026, 9, 14, 13, 0)
        res_h6 = compute_widget_payload(six_hour_timetable, dt_h6)
        self.assertEqual(res_h6["status"], "IN_CLASS")
        self.assertIn("TELECOMUNICAZIONI", res_h6["title"])
        self.assertIn("Fine tra 36 min", res_h6["time_left"])

        # 3. Dopo la fine delle 6 ore (13:40)
        dt_after = datetime(2026, 9, 14, 13, 40)
        res_after = compute_widget_payload(six_hour_timetable, dt_after)
        self.assertEqual(res_after["status"], "FINISHED")

    def test_normalize_multihour_slots(self):
        """Verifica lo sdoppiamento di lezioni che coprono 2 ore (es. TPSIT LAB 09:58-11:42)"""
        raw_timetable = {
            "classe": "4 CINF** (art. con 4 DGR)",
            "giorni": [
                {
                    "giorno": "Mercoledì",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "aula": "C 140"},
                        {"ora": 2, "inizio": "08:58", "fine": "09:48", "materia": "RELIGIONE", "aula": "C 140"},
                        {"ora": 3, "inizio": "09:58", "fine": "11:42", "materia": "TPSIT LAB.", "aula": "B 045", "is_lab": True}
                    ]
                }
            ]
        }

        normalized = normalize_timetable_multihour_slots(raw_timetable)
        mercoledi_lezioni = normalized["giorni"][0]["lezioni"]

        self.assertEqual(len(mercoledi_lezioni), 4)
        h3 = next(l for l in mercoledi_lezioni if l["ora"] == 3)
        h4 = next(l for l in mercoledi_lezioni if l["ora"] == 4)

        self.assertEqual(h3["materia"], "TPSIT LAB.")
        self.assertEqual(h3["inizio"], "09:58")
        self.assertEqual(h3["fine"], "10:48")
        self.assertEqual(h3["aula"], "B 045")
        self.assertTrue(h3["is_lab"])

        self.assertEqual(h4["materia"], "TPSIT LAB.")
        self.assertEqual(h4["inizio"], "10:52")
        self.assertEqual(h4["fine"], "11:42")
        self.assertEqual(h4["aula"], "B 045")
        self.assertTrue(h4["is_lab"])

    def test_recess_sanitization_and_third_break(self):
        """Verifica la rimozione delle ricreazioni dalle lezioni e il funzionamento della 3ª ricreazione nel widget"""
        raw_timetable = {
            "classe": "4 BINF",
            "giorni": [
                {
                    "giorno": "Martedì",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "RELIGIONE", "aula": "B 060"},
                        {"ora": 2, "inizio": "08:58", "fine": "09:48", "materia": "INFORMATICA", "aula": "B 060"},
                        {"ora": 3, "inizio": "09:58", "fine": "10:48", "materia": "TPSIT LAB.", "aula": "B 045"},
                        {"ora": 4, "inizio": "10:52", "fine": "11:42", "materia": "TPSIT LAB.", "aula": "B 045"},
                        {"ora": 5, "inizio": "11:52", "fine": "12:42", "materia": "ITALIANO", "aula": "B 040"},
                        {"ora": 6, "inizio": "12:46", "fine": "13:36", "materia": "MATEMATICA", "aula": "C 195"},
                        {"ora": 7, "inizio": "13:36", "fine": "13:48", "materia": "Terza ricreazione", "aula": "C 195"},
                        {"ora": 8, "inizio": "13:48", "fine": "14:00", "materia": "Terza ricreazione", "aula": "C 195"},
                        {"ora": 9, "inizio": "14:00", "fine": "14:50", "materia": "TELECOMUNICAZIONI LAB.", "aula": "(L030)"}
                    ]
                }
            ]
        }

        normalized = normalize_timetable_multihour_slots(raw_timetable)
        mar_lezioni = normalized["giorni"][0]["lezioni"]
        self.assertEqual(len(mar_lezioni), 7)
        self.assertFalse(any("ricreazione" in l["materia"].lower() for l in mar_lezioni))
        last_l = mar_lezioni[-1]
        self.assertEqual(last_l["ora"], 7)
        self.assertEqual(last_l["materia"], "TELECOMUNICAZIONI LAB.")

        # Test widget durante la 3ª ricreazione (13:45)
        dt_break3 = datetime(2026, 9, 15, 13, 45) # 15 settembre 2026 era Martedì
        res_b3 = compute_widget_payload(normalized, dt_break3)
        self.assertEqual(res_b3["status"], "BREAK")
        self.assertEqual(res_b3["badge"], "RICREAZIONE")
        self.assertIn("TELECOMUNICAZIONI", res_b3["subtitle"])
        self.assertIn("15 min", res_b3["subtitle"])

    def test_rome_timezone_dst_handling(self):
        """Verifica la conversione da UTC a Europe/Rome sia in ora legale (CEST +2) che solare (CET +1)"""
        from datetime import timezone
        from sync_timetable import to_rome_datetime

        # Estate (CEST = UTC+2): Lunedì 2026-09-14 06:30 UTC -> 08:30 Rome (SISTEMI E RETI LAB)
        utc_summer = datetime(2026, 9, 14, 6, 30, tzinfo=timezone.utc)
        res_summer = compute_widget_payload(self.mock_data, utc_summer)
        self.assertEqual(res_summer["status"], "IN_CLASS")
        self.assertEqual(res_summer["updated_at"], "08:30")
        self.assertIn("SISTEMI E RETI", res_summer["title"])

        # Inverno (CET = UTC+1): Lunedì 2026-11-09 07:30 UTC -> 08:30 Rome (SISTEMI E RETI LAB)
        utc_winter = datetime(2026, 11, 9, 7, 30, tzinfo=timezone.utc)
        res_winter = compute_widget_payload(self.mock_data, utc_winter)
        self.assertEqual(res_winter["status"], "IN_CLASS")
        self.assertEqual(res_winter["updated_at"], "08:30")

        # Cambio giorno a mezzanotte UTC->Rome: Domenica 2026-11-08 23:30 UTC -> Lunedì 00:30 CET (< 07:00)
        utc_midnight_rollover = datetime(2026, 11, 8, 23, 30, tzinfo=timezone.utc)
        rome_dt = to_rome_datetime(utc_midnight_rollover)
        self.assertEqual(rome_dt.weekday(), 0)
        self.assertEqual(rome_dt.hour, 0)
        res_rollover = compute_widget_payload(self.mock_data, utc_midnight_rollover)
        self.assertEqual(res_rollover["status"], "BEFORE_SCHOOL")
        self.assertEqual(res_rollover["flight_visible"], 0)

    def test_main_fails_loudly_without_api_key_and_preserves_existing(self):
        """Se l'immagine cambia ma GEMINI_API_KEY manca, sync_timetable.main() deve fallire senza sovrascrivere timetable.json reale"""
        import json
        import os
        import tempfile
        from unittest.mock import patch
        import sync_timetable

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            img_path = tmp_path / "changed.png"
            img_path.write_bytes(b"fake-changed-png-bytes")

            out_json = tmp_path / "timetable.json"
            widget_json = tmp_path / "widget_data.json"
            real_payload = {
                "classe": "4 BINF",
                "data_decorrenza": "dal 9 novembre 2026",
                "giorni": [{"giorno": "Lunedì", "lezioni": [{"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "aula": "B 055"}]}],
                "verification": {"verified": True, "status": "VERIFIED_LIVE_SPAGGIARI", "hash": "00000000000000000000000000000000"}
            }
            out_json.write_text(json.dumps(real_payload), encoding="utf-8")
            widget_json.write_text(json.dumps({"status": "UNCHANGED"}), encoding="utf-8")

            argv = [
                "sync_timetable.py",
                "--image", str(img_path),
                "--class-name", "4 BINF",
                "--output", str(out_json),
                "--widget-output", str(widget_json),
                "--cache-dir", str(tmp_path / "cache")
            ]
            clean_env = {
                k: v for k, v in os.environ.items()
                if k not in ("GEMINI_API_KEY", "TIMETABLE_URL", "TIMETABLE_IMAGE_URL")
            }
            with patch.object(sync_timetable, "load_env"), patch.dict(os.environ, clean_env, clear=True), patch.object(sys, "argv", argv):
                with self.assertRaises(SystemExit) as ctx:
                    sync_timetable.main()
                self.assertNotEqual(ctx.exception.code, 0)

            self.assertEqual(json.loads(out_json.read_text(encoding="utf-8")), real_payload)
            self.assertEqual(json.loads(widget_json.read_text(encoding="utf-8")), {"status": "UNCHANGED"})

    def test_main_skips_gemini_when_json_hash_matches(self):
        """Anche senza cache locale su runner CI pulito, verification.hash in timetable.json evita chiamate Gemini ridondanti"""
        import hashlib
        import json
        import os
        import tempfile
        from unittest.mock import patch
        import sync_timetable

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            png_bytes = b"identical-timetable-image-bytes"
            img_hash = hashlib.md5(png_bytes).hexdigest()
            img_path = tmp_path / "same.png"
            img_path.write_bytes(png_bytes)

            out_json = tmp_path / "timetable.json"
            widget_json = tmp_path / "widget_data.json"
            real_payload = {
                "classe": "4 BINF",
                "data_decorrenza": "dal 9 novembre 2026",
                "giorni": [{"giorno": "Lunedì", "lezioni": [{"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "aula": "B 055"}]}],
                "verification": {"verified": True, "status": "VERIFIED_LIVE_SPAGGIARI", "hash": img_hash}
            }
            out_json.write_text(json.dumps(real_payload), encoding="utf-8")
            widget_json.write_text(json.dumps({"status": "EXISTING_WIDGET"}), encoding="utf-8")

            argv = [
                "sync_timetable.py",
                "--image", str(img_path),
                "--class-name", "4 BINF",
                "--output", str(out_json),
                "--widget-output", str(widget_json),
                "--cache-dir", str(tmp_path / "empty_ci_cache")
            ]
            clean_env = {
                k: v for k, v in os.environ.items()
                if k not in ("GEMINI_API_KEY", "TIMETABLE_URL", "TIMETABLE_IMAGE_URL")
            }
            with patch.object(sync_timetable, "load_env"), patch.dict(os.environ, clean_env, clear=True), patch.object(sys, "argv", argv):
                sync_timetable.main()

            self.assertEqual(json.loads(widget_json.read_text(encoding="utf-8")), {"status": "EXISTING_WIDGET"})
            self.assertEqual((tmp_path / "empty_ci_cache" / "hash_4_BINF.txt").read_text(encoding="utf-8").strip(), img_hash)

    def test_canonicalize_italian_day_and_widget_lookup(self):
        """Giorni minuscoli o senza accento devono essere canonicalizzati e risolti correttamente"""
        self.assertEqual(canonicalize_italian_day("lunedi"), "Lunedì")
        self.assertEqual(canonicalize_italian_day("MARTEDÌ"), "Martedì")
        self.assertEqual(canonicalize_italian_day("mercoledi"), "Mercoledì")
        self.assertEqual(canonicalize_italian_day("gio"), "Giovedì")
        self.assertEqual(canonicalize_italian_day("venerdì"), "Venerdì")
        self.assertEqual(canonicalize_italian_day("sabato"), "Sabato")
        self.assertEqual(canonicalize_italian_day("Dom"), "Domenica")

        raw_lowercase = {
            "classe": "4 BINF",
            "giorni": [
                {
                    "giorno": "lunedi",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "SISTEMI E RETI LAB.", "aula": "B 010"}
                    ],
                },
                {
                    "giorno": "martedi",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "aula": "B 055"}
                    ],
                },
            ],
        }
        res_in_class = compute_widget_payload(raw_lowercase, datetime(2026, 9, 14, 8, 20))
        self.assertEqual(res_in_class["status"], "IN_CLASS")
        self.assertIn("SISTEMI E RETI", res_in_class["title"])

        res_finished = compute_widget_payload(raw_lowercase, datetime(2026, 9, 14, 12, 15))
        self.assertEqual(res_finished["status"], "FINISHED")
        self.assertIn("ITALIANO", res_finished["subtitle"])

        normalized = normalize_timetable_multihour_slots(raw_lowercase)
        self.assertEqual([g["giorno"] for g in normalized["giorni"]], ["Lunedì", "Martedì"])

    def test_reconcile_normalized_multihour_and_ora_alignment(self):
        """Dopo normalize, un blocco da 2h in pass2 e due slot da 1h in pass1 devono riconciliarsi al 100% e allinearsi per ora"""
        pass1 = {
            "classe": "4 CINF",
            "giorni": [
                {
                    "giorno": "mercoledi",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "docenti": [], "aula": "C 140", "is_lab": False},
                        {"ora": 2, "inizio": "08:58", "fine": "09:48", "materia": "STORIA", "docenti": [], "aula": "C 140", "is_lab": False},
                        {"ora": 3, "inizio": "09:58", "fine": "10:48", "materia": "TPSIT LAB.", "docenti": [], "aula": "B 045", "is_lab": True},
                        {"ora": 4, "inizio": "10:52", "fine": "11:42", "materia": "TPSIT LAB.", "docenti": [], "aula": "B 045", "is_lab": True},
                    ],
                }
            ],
        }
        pass2 = {
            "classe": "",
            "giorni": [
                {
                    "giorno": "Mercoledì",
                    "lezioni": [
                        {"ora": 1, "inizio": "08:00", "fine": "08:54", "materia": "ITALIANO", "docenti": [], "aula": "C 140", "is_lab": False},
                        # pass2 salta ora 2 e lascia 3+4 unificate in un unico blocco >65 min
                        {"ora": 3, "inizio": "09:58", "fine": "11:42", "materia": "TPSIT LAB.", "docenti": [], "aula": "B 045", "is_lab": True},
                    ],
                }
            ],
        }
        norm1 = normalize_timetable_multihour_slots(pass1)
        norm2 = normalize_timetable_multihour_slots(pass2)
        reconciled = reconcile_timetables(norm1, norm2, "gemini-3.8-flash", "gemini-3.8-flash")
        self.assertEqual(reconciled["giorni"][0]["giorno"], "Mercoledì")
        by_ora = {l["ora"]: l for l in reconciled["giorni"][0]["lezioni"]}
        self.assertEqual(set(by_ora.keys()), {1, 2, 3, 4})
        self.assertEqual(by_ora[3]["materia"], "TPSIT LAB.")
        self.assertEqual(by_ora[4]["materia"], "TPSIT LAB.")

    def test_download_image_retries_transient_502(self):
        """Errori HTTP transienti 5xx durante il download Spaggiari vengono ritentati prima di fallire"""
        from unittest.mock import MagicMock, patch
        import tempfile

        resp_502 = MagicMock(status_code=502, headers={})
        resp_200 = MagicMock(status_code=200, headers={})
        resp_200.iter_content.return_value = [b"valid-png-data"]

        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "out.png"
            with patch("sync_timetable.requests.get", side_effect=[resp_502, resp_200]) as mock_get, patch("sync_timetable._time_mod.sleep"):
                status = download_image_with_status("https://example.com/test.png", str(dest))
            self.assertEqual(status, "updated")
            self.assertEqual(mock_get.call_count, 2)
            self.assertEqual(dest.read_bytes(), b"valid-png-data")

    def test_extract_with_fallback_retries_503_and_uses_extra_model(self):
        """Su errori 503 UNAVAILABLE persistenti, ritenta 3 volte per modello e scala ai fallback aggiuntivi"""
        from unittest.mock import patch

        err_503 = RuntimeError(
            "503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is currently experiencing high demand.'}}"
        )
        expected_payload = {"classe": "4 BINF", "giorni": []}
        attempted_models = []

        def fake_call(client, image_bytes, mime_type, prompt, model_name):
            attempted_models.append(model_name)
            if model_name in ("gemini-3.5-flash-lite", "gemini-3.8-flash"):
                raise err_503
            if model_name == "gemini-3.6-flash":
                return expected_payload
            raise AssertionError(f"Modello inatteso: {model_name}")

        with patch("google.genai.Client") as mock_client_cls, patch(
            "sync_timetable.call_gemini_vision_single", side_effect=fake_call
        ) as mock_call, patch("sync_timetable._time_mod.sleep") as mock_sleep:
            data, model_used = extract_with_fallback(
                b"fake-png",
                "image/png",
                "prompt",
                "gemini-3.5-flash-lite",
                "gemini-3.8-flash",
                "fake-api-key",
            )

        self.assertTrue(mock_client_cls.called)
        self.assertEqual(model_used, "gemini-3.6-flash")
        self.assertEqual(data, expected_payload)
        self.assertEqual(
            attempted_models,
            [
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash-lite",
                "gemini-3.8-flash",
                "gemini-3.8-flash",
                "gemini-3.8-flash",
                "gemini-3.6-flash",
            ],
        )
        self.assertEqual(mock_call.call_count, 7)
        self.assertEqual(mock_sleep.call_count, 4)

    def test_double_scan_degrades_gracefully_when_pass2_hits_503(self):
        """In double scan, se Pass 1 riesce e Pass 2 fallisce con 503, usa Pass 1 marcandolo SINGLE_PASS_DEGRADED"""
        from unittest.mock import patch
        import json
        import tempfile

        pass1_payload = get_sample_mock_data("4 BINF")
        pass1_payload["data_decorrenza"] = "In vigore dal 9 Novembre 2026"

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "timetable.png"
            img_path.write_bytes(b"fake-png-bytes")
            out_json = Path(tmp) / "timetable.json"

            with patch(
                "sync_timetable.extract_with_fallback",
                side_effect=[
                    (pass1_payload, "gemini-3.5-flash-lite"),
                    RuntimeError("503 UNAVAILABLE"),
                ],
            ):
                result = extract_timetable_with_gemini(
                    str(img_path),
                    class_name="4 BINF",
                    api_key="fake-api-key",
                    scan_mode="double",
                )

            v = result.get("verification", {})
            self.assertTrue(v.get("verified"))
            self.assertEqual(v.get("scan_mode"), "double")
            self.assertEqual(v.get("status"), "SINGLE_PASS_DEGRADED")
            self.assertEqual(v.get("pass1_model"), "gemini-3.5-flash-lite")
            self.assertIn("503 UNAVAILABLE", v.get("pass2_error", ""))
            self.assertGreaterEqual(len(result.get("giorni", [])), 5)

            out_json.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
            loaded = get_existing_real_timetable(str(out_json), "4 BINF")
            self.assertIsNotNone(loaded)
            self.assertEqual(loaded["verification"]["status"], "SINGLE_PASS_DEGRADED")

if __name__ == "__main__":
    unittest.main()
