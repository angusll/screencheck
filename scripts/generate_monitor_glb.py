#!/usr/bin/env python3
"""Generalized Monitor Model -> Spec Search -> AR-Ready glTF 2.0 (.glb) Pipeline.

Usage examples:
  uv run --python 3.12 scripts/generate_monitor_glb.py "LG 39GX950B"
  uv run --python 3.12 scripts/generate_monitor_glb.py "Dell U2723QE"
  uv run --python 3.12 scripts/generate_monitor_glb.py "ASUS PG32UCDM" --stand-style v-leg
  uv run --python 3.12 scripts/generate_monitor_glb.py "LG 45GX950A" --save-spec

Spec resolution order:
  1. Verified local registry (scripts/monitor_specs.json), unless --refresh is passed
  2. Direct spec page (--url https://...)
  3. Live web search via sanctioned API keys if set in environment:
       - GEMINI_API_KEY (Gemini API default: gemini-4-hydrogen + Google Search grounding -> JSON)
       - TAVILY_API_KEY (Tavily Search API)
       - BRAVE_API_KEY  (Brave Web Search API)
       - SERPER_API_KEY (Serper Google Search API)
  4. Offline model-number heuristic fallback (extracts diagonal, brand, curve, stand style)
  5. Optional --spec-json and explicit CLI dimension flags always take highest priority

All generated .glb files follow ScreenCheck conventions:
  - 1 unit = 1.000 meter, Y-up, +Z front, desk surface at y = 0
  - Node hierarchy: <ModelRoot> -> PanelAssembly (movable Y) + StandAssembly (hideable for Arm mode)
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import math
import os
import re
import socket
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Sequence

Vec3 = tuple[float, float, float]

REPO_ROOT = Path(__file__).resolve().parent.parent
REGISTRY_PATH = Path(__file__).resolve().parent / "monitor_specs.json"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "public" / "models"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
SAFE_MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$", re.I)
MAX_HTTP_BYTES = 2 * 1024 * 1024  # 2 MB cap
HTTP_TIMEOUT_S = 12

ASPECT_RATIOS: dict[str, tuple[float, float]] = {
    "16:9": (16.0, 9.0),
    "16:10": (16.0, 10.0),
    "21:9": (21.0, 9.0),
    "32:9": (32.0, 9.0),
}

STAND_STYLES = ("flat-slab", "v-leg", "l-minimal")
REAR_ACCENTS = ("none", "hexagon", "ring")
FINISHES = ("matte-black", "gunmetal", "silver")


# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------
@dataclass
class MonitorSpecData:
    model: str
    slug: str
    diagonal_in: float
    aspect: str
    curvature_r_mm: float | None
    width_mm: float
    panel_height_mm: float
    panel_depth_mm: float
    total_depth_mm: float
    min_height_mm: float
    max_height_mm: float
    stand_style: str = "flat-slab"
    rear_accent: str = "none"
    chassis_finish: str = "matte-black"
    stand_finish: str = "gunmetal"
    bezel_top_mm: float = 8.0
    bezel_side_mm: float = 10.0
    bezel_bottom_mm: float = 12.0
    source: str = "inferred"
    aliases: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Security & sanitization helpers
# ---------------------------------------------------------------------------
def slugify_model(model: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", model.lower()).strip("-")
    slug = re.sub(r"-{2,}", "-", slug)
    if not slug or len(slug) > 80:
        raise ValueError(f"Invalid model name for output slug: {model!r}")
    return slug


def safe_output_path(output_dir: Path, slug: str, explicit_output: str | None) -> Path:
    if explicit_output:
        target = Path(explicit_output).resolve()
        if target.suffix.lower() != ".glb":
            raise ValueError("Output file must have a .glb extension.")
        return target
    base = output_dir.resolve()
    target = (base / f"{slug}.glb").resolve()
    if not str(target).startswith(str(base) + os.sep):
        raise ValueError("Output path escaped target directory.")
    return target


def validate_public_https_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError(f"Only public https:// URLs are allowed: {url!r}")
    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Refusing to fetch localhost/loopback URL.")
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError(f"Could not resolve host {host!r}: {exc}") from exc
    for info in infos:
        ip_str = info[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        ):
            raise ValueError(f"Refusing to fetch non-public IP {ip_str} for host {host!r}.")
    return url


class _SafeHttpsRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved_url = urllib.parse.urljoin(req.full_url, newurl)
        validate_public_https_url(resolved_url)
        return super().redirect_request(req, fp, code, msg, headers, resolved_url)


_SAFE_HTTPS_OPENER = urllib.request.build_opener(_SafeHttpsRedirectHandler)


def http_request_bytes(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
) -> tuple[int, bytes]:
    validate_public_https_url(url)
    req_headers = {
        "User-Agent": "ScreenCheck-GLB-Pipeline/1.0 (+https://ar-screen-check.vercel.app)",
        "Accept": "application/json, text/html;q=0.9, */*;q=0.5",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    with _SAFE_HTTPS_OPENER.open(req, timeout=HTTP_TIMEOUT_S) as resp:
        data = resp.read(MAX_HTTP_BYTES)
        return resp.status, data


# ---------------------------------------------------------------------------
# Stage 1: Spec search, parsing & normalization
# ---------------------------------------------------------------------------
def load_registry() -> dict[str, dict[str, Any]]:
    if not REGISTRY_PATH.exists():
        return {}
    return json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))


def save_to_registry(spec: MonitorSpecData) -> None:
    registry = load_registry()
    entry = asdict(spec)
    entry.pop("slug", None)
    registry[spec.slug] = entry
    REGISTRY_PATH.write_text(json.dumps(registry, indent=2) + "\n", encoding="utf-8")


def find_in_registry(model_query: str) -> dict[str, Any] | None:
    registry = load_registry()
    norm_q = slugify_model(model_query)
    if norm_q in registry:
        return dict(registry[norm_q])
    q_lower = model_query.strip().lower()
    for slug, entry in registry.items():
        if slug == norm_q or entry.get("model", "").strip().lower() == q_lower:
            return dict(entry)
        for alias in entry.get("aliases", []):
            if alias.strip().lower() == q_lower or slugify_model(alias) == norm_q:
                return dict(entry)
    return None


def infer_defaults_from_model_name(model_name: str) -> dict[str, Any]:
    """Derive sensible physical defaults from a monitor model string when fields are missing."""
    upper = model_name.upper()

    # Diagonal inches heuristic (e.g. 24, 27, 32, 34, 38, 39, 42, 45, 49, 57)
    diag = 27.0
    for pattern in (
        r'(?:^|\b)(1[5-9]|2[2-9]|3[0-9]|4[0-9]|5[0-7])(?:"|\s*inch|\s*in\b)',
        r'(?:^|\b|[A-Z]{1,4})(24|27|28|32|34|38|39|40|42|45|48|49|55|57)(?=[A-Z]{1,5}(?:\d|\b)|\d{2}[A-Z])',
    ):
        m = re.search(pattern, upper)
        if m:
            diag = float(m.group(1))
            break

    # Aspect ratio heuristic
    if diag >= 49 or "G9" in upper or "32:9" in upper:
        aspect = "32:9"
    elif diag in (34, 38, 39, 40, 45) or "21:9" in upper or "WQHD" in upper or "5K2K" in upper:
        aspect = "21:9"
    elif "16:10" in upper:
        aspect = "16:10"
    else:
        aspect = "16:9"

    # Curvature heuristic
    curve_match = re.search(r"\b(800|1000|1500|1800|1900|2300|3800)R\b", upper)
    if curve_match:
        curvature_r_mm: float | None = float(curve_match.group(1))
    elif aspect == "32:9":
        curvature_r_mm = 1800.0 if "OLED" in upper else 1000.0
    elif aspect == "21:9" and diag >= 34:
        curvature_r_mm = 1800.0
    else:
        curvature_r_mm = None

    # Brand aesthetic heuristics
    if "LG" in upper:
        stand_style = "flat-slab"
        rear_accent = "hexagon" if ("GX" in upper or "GS" in upper or "GR" in upper or "ULTRAGEAR" in upper) else "none"
        chassis_finish, stand_finish = "matte-black", "gunmetal"
    elif "SAMSUNG" in upper or "ODYSSEY" in upper:
        stand_style = "flat-slab" if "OLED" in upper else "v-leg"
        rear_accent = "ring"
        chassis_finish, stand_finish = ("silver", "silver") if "OLED" in upper else ("matte-black", "gunmetal")
    elif "ASUS" in upper or "ROG" in upper or "PG" in upper or "MSI" in upper:
        stand_style = "v-leg"
        rear_accent = "none"
        chassis_finish, stand_finish = "matte-black", "gunmetal"
    elif "APPLE" in upper or "STUDIO DISPLAY" in upper or "PRO DISPLAY" in upper:
        stand_style = "l-minimal"
        rear_accent = "none"
        chassis_finish, stand_finish = "silver", "silver"
    elif "DELL" in upper or "ULTRASHARP" in upper:
        stand_style = "flat-slab"
        rear_accent = "none"
        chassis_finish, stand_finish = "silver", "silver"
    else:
        stand_style = "flat-slab"
        rear_accent = "none"
        chassis_finish, stand_finish = "matte-black", "gunmetal"

    return {
        "diagonal_in": diag,
        "aspect": aspect,
        "curvature_r_mm": curvature_r_mm,
        "stand_style": stand_style,
        "rear_accent": rear_accent,
        "chassis_finish": chassis_finish,
        "stand_finish": stand_finish,
    }


def parse_dimensions_from_text(text: str, model_name: str) -> dict[str, Any]:
    """Extract monitor dimensions and curvature from free-form web/spec text."""
    extracted: dict[str, Any] = {}
    cleaned = re.sub(r"<[^>]+>", " ", text)
    cleaned = re.sub(r"\s+", " ", cleaned)

    # Curvature (e.g. 1500R, 1800R, 1000R, 800R)
    m_curve = re.search(r"\b(800|1000|1200|1500|1800|1900|2300|3800)\s*R\b", cleaned, re.I)
    if m_curve:
        extracted["curvature_r_mm"] = float(m_curve.group(1))
    elif re.search(r"\bflat\s+(?:panel|screen|display|monitor)\b", cleaned, re.I):
        extracted["curvature_r_mm"] = None

    # Aspect ratio
    m_aspect = re.search(r"\b(16:9|16:10|21:9|32:9)\b", cleaned)
    if m_aspect:
        extracted["aspect"] = m_aspect.group(1)

    # Diagonal
    m_diag = re.search(r'\b(2[2-9]|3[0-9]|4[0-9]|5[0-7])(?:\.\d)?\s*(?:"|inch|in\b)', cleaned, re.I)
    if m_diag:
        extracted["diagonal_in"] = float(m_diag.group(1))

    # W x H x D triples in mm (e.g. "921.4 x 405.0 x 118.7 mm")
    triple_pat = re.compile(
        r"(\d{3,4}(?:\.\d+)?)\s*[x×]\s*(\d{3,4}(?:\.\d+)?)\s*[x×]\s*(\d{2,3}(?:\.\d+)?)\s*mm",
        re.I,
    )
    triples: list[tuple[int, float, float, float]] = []
    for m in triple_pat.finditer(cleaned):
        w, h, d = float(m.group(1)), float(m.group(2)), float(m.group(3))
        if 350 <= w <= 1600 and 200 <= h <= 950 and 15 <= d <= 500:
            triples.append((m.start(), w, h, d))

    # Classify triples by nearby context ("without stand" vs "with stand")
    without_stand: list[tuple[float, float, float]] = []
    with_stand: list[tuple[float, float, float]] = []
    for pos, w, h, d in triples:
        ctx = cleaned[max(0, pos - 90) : pos + 40].lower()
        if "without stand" in ctx or "no stand" in ctx or "panel only" in ctx:
            without_stand.append((w, h, d))
        elif "with stand" in ctx or "stand" in ctx:
            with_stand.append((w, h, d))

    if without_stand:
        w, h, d = without_stand[0]
        extracted["width_mm"] = w
        extracted["panel_height_mm"] = h
        extracted["panel_depth_mm"] = d
    if with_stand:
        widths = [t[0] for t in with_stand]
        heights = [t[1] for t in with_stand]
        depths = [t[2] for t in with_stand]
        extracted.setdefault("width_mm", widths[0])
        extracted["min_height_mm"] = min(heights)
        extracted["max_height_mm"] = max(heights)
        extracted["total_depth_mm"] = max(depths)
    elif triples and not without_stand:
        # Sort by depth: shallowest is likely without stand, deepest is with stand
        triples_sorted = sorted(triples, key=lambda t: t[3])
        _, w0, h0, d0 = triples_sorted[0]
        _, w1, h1, d1 = triples_sorted[-1]
        extracted["width_mm"] = w0
        if len(triples_sorted) >= 2 and d1 > d0 + 30:
            extracted["panel_height_mm"] = h0
            extracted["panel_depth_mm"] = d0
            extracted["max_height_mm"] = h1
            extracted["total_depth_mm"] = d1

    # Stand style & rear accent hints
    lower = cleaned.lower()
    if "unity hexagon" in lower or "hexagon lighting" in lower:
        extracted["rear_accent"] = "hexagon"
    elif "coresync" in lower or "core lighting" in lower or "rgb ring" in lower:
        extracted["rear_accent"] = "ring"
    if "v-shaped" in lower or "tripod" in lower:
        extracted["stand_style"] = "v-leg"
    elif "flat foot" in lower or "flat base" in lower or "l-stand" in lower:
        extracted["stand_style"] = "flat-slab"

    _ = model_name
    return extracted


def search_spec_via_gemini(
    model_name: str,
    api_key: str,
    gemini_model: str = DEFAULT_GEMINI_MODEL,
) -> dict[str, Any] | None:
    if not SAFE_MODEL_ID_RE.match(gemini_model):
        raise ValueError(f"Invalid Gemini model ID: {gemini_model!r}")
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{gemini_model}:generateContent"
    )
    prompt = (
        f"Look up the official manufacturer physical dimensions for the monitor '{model_name}'. "
        "Return ONLY a JSON object with these exact keys (use null if unknown): "
        "diagonal_in (number), aspect ('16:9'|'16:10'|'21:9'|'32:9'), "
        "curvature_r_mm (number or null for flat), width_mm (number), "
        "panel_height_mm (without stand, number), panel_depth_mm (without stand, number), "
        "total_depth_mm (with stand, number), min_height_mm (with stand lowest, number), "
        "max_height_mm (with stand highest, number), "
        "stand_style ('flat-slab'|'v-leg'|'l-minimal'), "
        "rear_accent ('none'|'hexagon'|'ring'), "
        "chassis_finish ('matte-black'|'gunmetal'|'silver'), "
        "stand_finish ('matte-black'|'gunmetal'|'silver')."
    )
    payload = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "tools": [{"google_search": {}}],
            "generationConfig": {"temperature": 0.1},
        }
    ).encode("utf-8")
    try:
        _, raw = http_request_bytes(
            url,
            method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            body=payload,
        )
        data = json.loads(raw.decode("utf-8"))
        parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        text = "\n".join(p.get("text", "") for p in parts if isinstance(p, dict))
        m_json = re.search(r"\{[\s\S]*\}", text)
        if not m_json:
            return None
        parsed = json.loads(m_json.group(0))
        if isinstance(parsed, dict):
            parsed["source"] = f"Gemini API ({gemini_model}) + Google Search grounding"
            return parsed
    except Exception as exc:
        print(f"[warn] Gemini spec search failed: {exc}", file=sys.stderr)
    return None


def search_spec_via_search_api(
    model_name: str,
    gemini_model: str = DEFAULT_GEMINI_MODEL,
) -> dict[str, Any] | None:
    query = f"{model_name} monitor dimensions with stand without stand mm curvature"

    gemini_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if gemini_key:
        res = search_spec_via_gemini(model_name, gemini_key, gemini_model)
        if res:
            return res

    tavily_key = os.environ.get("TAVILY_API_KEY")
    if tavily_key:
        try:
            body = json.dumps({"query": query, "search_depth": "advanced", "max_results": 5}).encode("utf-8")
            _, raw = http_request_bytes(
                "https://api.tavily.com/search",
                method="POST",
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {tavily_key}"},
                body=body,
            )
            data = json.loads(raw.decode("utf-8"))
            snippets = " ".join(r.get("content", "") for r in data.get("results", []))
            parsed = parse_dimensions_from_text(snippets, model_name)
            if parsed:
                parsed["source"] = "Tavily Search API"
                return parsed
        except Exception as exc:
            print(f"[warn] Tavily spec search failed: {exc}", file=sys.stderr)

    brave_key = os.environ.get("BRAVE_API_KEY")
    if brave_key:
        try:
            url = "https://api.search.brave.com/res/v1/web/search?q=" + urllib.parse.quote(query)
            _, raw = http_request_bytes(url, headers={"X-Subscription-Token": brave_key})
            data = json.loads(raw.decode("utf-8"))
            snippets = " ".join(
                r.get("description", "") for r in data.get("web", {}).get("results", [])
            )
            parsed = parse_dimensions_from_text(snippets, model_name)
            if parsed:
                parsed["source"] = "Brave Search API"
                return parsed
        except Exception as exc:
            print(f"[warn] Brave spec search failed: {exc}", file=sys.stderr)

    serper_key = os.environ.get("SERPER_API_KEY")
    if serper_key:
        try:
            body = json.dumps({"q": query, "num": 5}).encode("utf-8")
            _, raw = http_request_bytes(
                "https://google.serper.dev/search",
                method="POST",
                headers={"Content-Type": "application/json", "X-API-KEY": serper_key},
                body=body,
            )
            data = json.loads(raw.decode("utf-8"))
            snippets = " ".join(r.get("snippet", "") for r in data.get("organic", []))
            parsed = parse_dimensions_from_text(snippets, model_name)
            if parsed:
                parsed["source"] = "Serper Search API"
                return parsed
        except Exception as exc:
            print(f"[warn] Serper spec search failed: {exc}", file=sys.stderr)

    return None


def fetch_spec_from_url(url: str, model_name: str) -> dict[str, Any]:
    _, raw = http_request_bytes(url)
    text = raw.decode("utf-8", errors="ignore")
    if "captcha" in text.lower() or "cf-browser-verification" in text.lower():
        raise RuntimeError(f"Target URL appears to be gated by an anti-bot challenge: {url}")
    parsed = parse_dimensions_from_text(text, model_name)
    parsed["source"] = f"URL ({urllib.parse.urlparse(url).hostname})"
    return parsed


def complete_spec_geometry(model_name: str, raw: dict[str, Any]) -> tuple[MonitorSpecData, list[str]]:
    """Fill any missing dimensions using physically accurate monitor math."""
    inferred_fields: list[str] = []
    defaults = infer_defaults_from_model_name(model_name)

    def pick(key: str, fallback: Any) -> Any:
        val = raw.get(key)
        if val is not None:
            return val
        inferred_fields.append(key)
        return fallback

    diag = float(pick("diagonal_in", defaults["diagonal_in"]))
    aspect = str(pick("aspect", defaults["aspect"]))
    if aspect not in ASPECT_RATIOS:
        aspect = "16:9"

    if "curvature_r_mm" in raw:
        curve_raw = raw["curvature_r_mm"]
        curvature_r_mm = None if (curve_raw is None or float(curve_raw) <= 0) else float(curve_raw)
    else:
        inferred_fields.append("curvature_r_mm")
        curvature_r_mm = defaults["curvature_r_mm"]

    ax, ay = ASPECT_RATIOS[aspect]
    diag_mm = diag * 25.4
    arc_active_w = diag_mm * ax / math.hypot(ax, ay)
    active_h = diag_mm * ay / math.hypot(ax, ay)

    bezel_top = float(raw.get("bezel_top_mm", 8.0))
    bezel_side = float(raw.get("bezel_side_mm", 10.0))
    bezel_bottom = float(raw.get("bezel_bottom_mm", 12.0))

    outer_arc_w = arc_active_w + 2.0 * bezel_side
    if curvature_r_mm is not None:
        half_ang = min(0.95, (outer_arc_w * 0.5) / curvature_r_mm)
        est_width_mm = 2.0 * curvature_r_mm * math.sin(half_ang)
        est_sagitta_mm = curvature_r_mm * (1.0 - math.cos(half_ang))
    else:
        est_width_mm = outer_arc_w
        est_sagitta_mm = 0.0

    est_panel_h = active_h + bezel_top + bezel_bottom
    est_panel_d = est_sagitta_mm + (48.0 if curvature_r_mm else 44.0)

    width_mm = float(pick("width_mm", round(est_width_mm, 1)))
    panel_height_mm = float(pick("panel_height_mm", round(est_panel_h, 1)))

    # Recompute true sagitta from final chord width so panel_depth_mm is always physically valid
    if curvature_r_mm is not None and width_mm * 0.5 < curvature_r_mm:
        true_sagitta_mm = curvature_r_mm * (1.0 - math.cos(math.asin((width_mm * 0.5) / curvature_r_mm)))
    else:
        true_sagitta_mm = 0.0

    panel_depth_mm = float(pick("panel_depth_mm", round(max(est_panel_d, true_sagitta_mm + 35.0), 1)))
    panel_depth_mm = max(panel_depth_mm, true_sagitta_mm + 18.0)

    est_total_d = max(panel_depth_mm + 115.0, 210.0 if diag < 34 else 270.0)
    total_depth_mm = float(pick("total_depth_mm", round(est_total_d, 1)))
    total_depth_mm = max(total_depth_mm, panel_depth_mm + 45.0)

    min_height_mm = float(pick("min_height_mm", round(panel_height_mm + 75.0, 1)))
    max_height_mm = float(pick("max_height_mm", round(min_height_mm + 110.0, 1)))
    if max_height_mm < min_height_mm:
        max_height_mm = min_height_mm

    stand_style = str(pick("stand_style", defaults["stand_style"]))
    if stand_style not in STAND_STYLES:
        stand_style = "flat-slab"

    rear_accent = str(pick("rear_accent", defaults["rear_accent"]))
    if rear_accent not in REAR_ACCENTS:
        rear_accent = "none"

    chassis_finish = str(pick("chassis_finish", defaults["chassis_finish"]))
    if chassis_finish not in FINISHES:
        chassis_finish = "matte-black"

    stand_finish = str(pick("stand_finish", defaults["stand_finish"]))
    if stand_finish not in FINISHES:
        stand_finish = "gunmetal"

    spec = MonitorSpecData(
        model=str(raw.get("model") or model_name),
        slug=slugify_model(model_name),
        diagonal_in=diag,
        aspect=aspect,
        curvature_r_mm=curvature_r_mm,
        width_mm=width_mm,
        panel_height_mm=panel_height_mm,
        panel_depth_mm=panel_depth_mm,
        total_depth_mm=total_depth_mm,
        min_height_mm=min_height_mm,
        max_height_mm=max_height_mm,
        stand_style=stand_style,
        rear_accent=rear_accent,
        chassis_finish=chassis_finish,
        stand_finish=stand_finish,
        bezel_top_mm=bezel_top,
        bezel_side_mm=bezel_side,
        bezel_bottom_mm=bezel_bottom,
        source=str(raw.get("source") or "heuristic-inferred"),
        aliases=list(raw.get("aliases") or []),
    )
    return spec, inferred_fields


# ---------------------------------------------------------------------------
# Stage 2: Generalized Parametric 3D Mesh Builder (Flat & Curved)
# ---------------------------------------------------------------------------
def v_sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_cross(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def v_norm(v: Vec3) -> Vec3:
    length = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if length < 1e-12:
        return (0.0, 1.0, 0.0)
    return (v[0] / length, v[1] / length, v[2] / length)


@dataclass
class MeshData:
    name: str
    material_index: int
    positions: list[Vec3] = field(default_factory=list)
    normals: list[Vec3] = field(default_factory=list)
    indices: list[int] = field(default_factory=list)

    def add_tri(
        self,
        a: Vec3,
        b: Vec3,
        c: Vec3,
        na: Vec3 | None = None,
        nb: Vec3 | None = None,
        nc: Vec3 | None = None,
    ) -> None:
        if na is None or nb is None or nc is None:
            fn = v_norm(v_cross(v_sub(b, a), v_sub(c, a)))
            na = nb = nc = fn
        base = len(self.positions)
        self.positions.extend((a, b, c))
        self.normals.extend((na, nb, nc))
        self.indices.extend((base, base + 1, base + 2))

    def add_quad(
        self,
        a: Vec3,
        b: Vec3,
        c: Vec3,
        d: Vec3,
        na: Vec3 | None = None,
        nb: Vec3 | None = None,
        nc: Vec3 | None = None,
        nd: Vec3 | None = None,
    ) -> None:
        if na is None or nb is None or nc is None or nd is None:
            fn = v_norm(v_cross(v_sub(b, a), v_sub(c, a)))
            na = nb = nc = nd = fn
        base = len(self.positions)
        self.positions.extend((a, b, c, d))
        self.normals.extend((na, nb, nc, nd))
        self.indices.extend((base, base + 1, base + 2, base, base + 2, base + 3))

    def add_box(self, x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> None:
        self.add_quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))
        self.add_quad((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0))
        self.add_quad((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1))
        self.add_quad((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0))
        self.add_quad((x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0))
        self.add_quad((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1))

    def add_frustum(
        self,
        ring0: Sequence[Vec3],
        ring1: Sequence[Vec3],
        cap0: bool = True,
        cap1: bool = True,
    ) -> None:
        n = len(ring0)
        assert n == len(ring1) and n >= 3
        for i in range(n):
            j = (i + 1) % n
            self.add_quad(ring0[i], ring0[j], ring1[j], ring1[i])
        if cap0:
            c0 = (
                sum(p[0] for p in ring0) / n,
                sum(p[1] for p in ring0) / n,
                sum(p[2] for p in ring0) / n,
            )
            for i in range(n):
                j = (i + 1) % n
                self.add_tri(c0, ring0[j], ring0[i])
        if cap1:
            c1 = (
                sum(p[0] for p in ring1) / n,
                sum(p[1] for p in ring1) / n,
                sum(p[2] for p in ring1) / n,
            )
            for i in range(n):
                j = (i + 1) % n
                self.add_tri(c1, ring1[i], ring1[j])


def finish_pbr(name: str, finish: str) -> dict[str, Any]:
    if finish == "silver":
        return {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.68, 0.70, 0.72, 1.0],
                "metallicFactor": 0.72,
                "roughnessFactor": 0.30,
            },
        }
    if finish == "gunmetal":
        return {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.11, 0.115, 0.125, 1.0],
                "metallicFactor": 0.65,
                "roughnessFactor": 0.36,
            },
        }
    return {
        "name": name,
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.055, 0.058, 0.064, 1.0],
            "metallicFactor": 0.12,
            "roughnessFactor": 0.58,
        },
    }


def build_monitor_scene(
    spec: MonitorSpecData,
) -> tuple[list[dict[str, Any]], list[MeshData], list[MeshData], float]:
    width_m = spec.width_mm / 1000.0
    panel_h = spec.panel_height_mm / 1000.0
    panel_d = spec.panel_depth_mm / 1000.0
    total_d = spec.total_depth_mm / 1000.0
    radius_m = (spec.curvature_r_mm / 1000.0) if spec.curvature_r_mm else None

    min_bottom_y = max(0.05, (spec.min_height_mm - spec.panel_height_mm) / 1000.0)
    max_bottom_y = max(min_bottom_y, (spec.max_height_mm - spec.panel_height_mm) / 1000.0)
    default_bottom_y = round((min_bottom_y + max_bottom_y) * 0.5, 4)

    bezel_top = spec.bezel_top_mm / 1000.0
    bezel_side = spec.bezel_side_mm / 1000.0
    bezel_bottom = spec.bezel_bottom_mm / 1000.0
    outer_rim = 0.0016

    if radius_m is not None:
        half_angle = math.asin(min(0.98, (width_m * 0.5) / radius_m))
        sagitta = radius_m * (1.0 - math.cos(half_angle))
    else:
        half_angle = 0.0
        sagitta = 0.0

    panel_rear_z = sagitta - panel_d
    stand_rear_z = sagitta - total_d
    wing_thick = min(0.012, max(0.006, (panel_d - sagitta) * 0.22))

    def surf_pt(u: float, y: float, back: float = 0.0) -> Vec3:
        """Map u in [-1, 1] across panel width onto flat or curved surface."""
        if radius_m is None:
            return (u * (width_m * 0.5), y, -back)
        ang = u * half_angle
        r = radius_m + back
        return (r * math.sin(ang), y, radius_m - r * math.cos(ang))

    def surf_nrm_front(u: float) -> Vec3:
        if radius_m is None:
            return (0.0, 0.0, 1.0)
        ang = u * half_angle
        return (-math.sin(ang), 0.0, math.cos(ang))

    def surf_nrm_back(u: float) -> Vec3:
        if radius_m is None:
            return (0.0, 0.0, -1.0)
        ang = u * half_angle
        return (math.sin(ang), 0.0, -math.cos(ang))

    def add_panel_slab(
        mesh: MeshData,
        u_min: float,
        u_max: float,
        y0: float,
        y1: float,
        back_front: float,
        back_rear: float,
        segs: int,
    ) -> None:
        if radius_m is not None and half_angle > 1e-6:
            back_half_ang = math.asin(min(0.99, (width_m * 0.5) / (radius_m + back_rear)))
            inset_u = max(0.0, 1.0 - (back_half_ang / half_angle))
        else:
            inset_u = 0.0
        for i in range(segs):
            t0 = i / segs
            t1 = (i + 1) / segs
            uf0 = u_min + (u_max - u_min) * t0
            uf1 = u_min + (u_max - u_min) * t1
            ub0 = (u_min + inset_u) + ((u_max - inset_u) - (u_min + inset_u)) * t0
            ub1 = (u_min + inset_u) + ((u_max - inset_u) - (u_min + inset_u)) * t1

            f_bl, f_br = surf_pt(uf0, y0, back_front), surf_pt(uf1, y0, back_front)
            f_tr, f_tl = surf_pt(uf1, y1, back_front), surf_pt(uf0, y1, back_front)
            nf0, nf1 = surf_nrm_front(uf0), surf_nrm_front(uf1)
            mesh.add_quad(f_bl, f_br, f_tr, f_tl, nf0, nf1, nf1, nf0)

            b_bl, b_br = surf_pt(ub0, y0, back_rear), surf_pt(ub1, y0, back_rear)
            b_tr, b_tl = surf_pt(ub1, y1, back_rear), surf_pt(ub0, y1, back_rear)
            nb0, nb1 = surf_nrm_back(ub0), surf_nrm_back(ub1)
            mesh.add_quad(b_br, b_bl, b_tl, b_tr, nb1, nb0, nb0, nb1)

            mesh.add_quad(f_tl, f_tr, b_tr, b_tl)
            mesh.add_quad(b_bl, b_br, f_br, f_bl)

        mesh.add_quad(
            surf_pt(u_min + inset_u, y0, back_rear),
            surf_pt(u_min, y0, back_front),
            surf_pt(u_min, y1, back_front),
            surf_pt(u_min + inset_u, y1, back_rear),
        )
        mesh.add_quad(
            surf_pt(u_max, y0, back_front),
            surf_pt(u_max - inset_u, y0, back_rear),
            surf_pt(u_max - inset_u, y1, back_rear),
            surf_pt(u_max, y1, back_front),
        )

    def add_panel_sheet(
        mesh: MeshData,
        u_min: float,
        u_max: float,
        y0: float,
        y1: float,
        back: float,
        segs: int,
    ) -> None:
        for i in range(segs):
            u0 = u_min + (u_max - u_min) * (i / segs)
            u1 = u_min + (u_max - u_min) * ((i + 1) / segs)
            n0, n1 = surf_nrm_front(u0), surf_nrm_front(u1)
            mesh.add_quad(
                surf_pt(u0, y0, back),
                surf_pt(u1, y0, back),
                surf_pt(u1, y1, back),
                surf_pt(u0, y1, back),
                n0,
                n1,
                n1,
                n0,
            )

    materials = [
        finish_pbr("Monitor_Chassis", spec.chassis_finish),          # 0
        finish_pbr("Monitor_StandMetal", spec.stand_finish),         # 1
        {                                                            # 2: Inner bezel
            "name": "Monitor_InnerBezel",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.015, 0.015, 0.018, 1.0],
                "metallicFactor": 0.05,
                "roughnessFactor": 0.25,
            },
        },
        {                                                            # 3: Active screen glass
            "name": "Monitor_ActiveScreen",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.025, 0.032, 0.045, 1.0],
                "metallicFactor": 0.08,
                "roughnessFactor": 0.18,
            },
        },
        {                                                            # 4: Rear RGB accent
            "name": "Monitor_RearRGB",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.55, 0.22, 0.95, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.30,
            },
            "emissiveFactor": [0.65, 0.22, 1.0],
        },
        {                                                            # 5: Stand column polymer
            "name": "Monitor_StandColumn",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.14, 0.145, 0.155, 1.0]
                if spec.stand_finish != "silver"
                else [0.62, 0.64, 0.67, 1.0],
                "metallicFactor": 0.18 if spec.stand_finish != "silver" else 0.65,
                "roughnessFactor": 0.50 if spec.stand_finish != "silver" else 0.34,
            },
        },
    ]

    segs = 64 if radius_m is not None else 4

    # --- Panel Assembly ---
    m_shell = MeshData("Panel_OuterShell", material_index=1)
    add_panel_slab(m_shell, -1.0, 1.0, 0.0, panel_h, 0.0, wing_thick, segs)

    rim_u = min(0.05, (outer_rim * 2.0) / width_m)
    m_bezel = MeshData("Panel_InnerBezel", material_index=2)
    add_panel_sheet(m_bezel, -1.0 + rim_u, 1.0 - rim_u, outer_rim, panel_h - outer_rim, -0.0003, segs)

    side_u = min(0.08, (bezel_side * 2.0) / width_m)
    m_screen = MeshData("Panel_ScreenGlass", material_index=3)
    add_panel_sheet(
        m_screen,
        -1.0 + side_u,
        1.0 - side_u,
        bezel_bottom,
        panel_h - bezel_top,
        -0.0007,
        segs,
    )

    # Rear sculpted electronics housing
    m_rear = MeshData("Rear_ElectronicsBox", material_index=0)
    cy = panel_h * 0.50
    rear_hw = min(width_m * 0.34, 0.32)
    rear_hh = min(panel_h * 0.35, 0.14)

    def rear_ring(hw: float, hh: float, ch: float, z_val: float, on_curve: bool) -> list[Vec3]:
        pts = [
            (-hw + ch, -hh),
            (hw - ch, -hh),
            (hw, -hh + ch),
            (hw, hh - ch),
            (hw - ch, hh),
            (-hw + ch, hh),
            (-hw, hh - ch),
            (-hw, -hh + ch),
        ]
        out: list[Vec3] = []
        for x, dy in pts:
            y = cy + dy
            if on_curve:
                u = max(-0.98, min(0.98, x / (width_m * 0.5)))
                _, _, zc = surf_pt(u, y, wing_thick * 0.9)
                out.append((x, y, zc))
            else:
                out.append((x, y, z_val + 0.003 * (x / max(0.01, hw)) ** 2))
        return list(reversed(out))

    r0 = rear_ring(rear_hw, rear_hh, 0.024, -wing_thick, True)
    r1 = rear_ring(rear_hw * 0.88, rear_hh * 0.88, 0.022, (panel_rear_z - wing_thick) * 0.55, False)
    r2 = rear_ring(rear_hw * 0.72, rear_hh * 0.72, 0.018, panel_rear_z, False)
    m_rear.add_frustum(r0, r1, cap0=False, cap1=False)
    m_rear.add_frustum(r1, r2, cap0=False, cap1=True)

    # 100x100 mm VESA mount plate
    m_vesa = MeshData("Rear_VESARecess", material_index=1)
    m_vesa.add_box(-0.052, 0.052, cy - 0.052, cy + 0.052, panel_rear_z + 0.0002, panel_rear_z + 0.006)

    panel_meshes = [m_shell, m_bezel, m_screen, m_rear, m_vesa]

    # Optional rear RGB accent
    if spec.rear_accent == "hexagon":
        m_rgb = MeshData("Rear_UnityHexagonRGB", material_index=4)
        rx, ry, bar_half = min(0.15, rear_hw * 0.55), min(0.072, rear_hh * 0.55), 0.0032
        hex_pts = [
            (-rx, 0.0),
            (-rx * 0.55, ry),
            (rx * 0.55, ry),
            (rx, 0.0),
            (rx * 0.55, -ry),
            (-rx * 0.55, -ry),
        ]
        for i in range(6):
            x0, y0 = hex_pts[i]
            x1, y1 = hex_pts[(i + 1) % 6]
            dx, dy = x1 - x0, y1 - y0
            seg_len = math.hypot(dx, dy)
            nx, ny = -dy / seg_len * bar_half, dx / seg_len * bar_half
            sx0, sy0 = x0 + dx * 0.07, cy + y0 + dy * 0.07
            sx1, sy1 = x1 - dx * 0.07, cy + y1 - dy * 0.07
            rf = [
                (sx0 - nx, sy0 - ny, panel_rear_z + 0.0025),
                (sx0 + nx, sy0 + ny, panel_rear_z + 0.0025),
                (sx1 + nx, sy1 + ny, panel_rear_z + 0.0025),
                (sx1 - nx, sy1 - ny, panel_rear_z + 0.0025),
            ]
            rb = [(p[0], p[1], panel_rear_z + 0.0002) for p in rf]
            m_rgb.add_frustum(rf, rb, cap0=False, cap1=True)
        panel_meshes.append(m_rgb)
    elif spec.rear_accent == "ring":
        m_rgb = MeshData("Rear_CoreSyncRingRGB", material_index=4)
        r_inner, r_outer = 0.060, 0.068
        n_ring = 32
        z_f, z_b = panel_rear_z + 0.0025, panel_rear_z + 0.0002
        for i in range(n_ring):
            a0 = (2.0 * math.pi * i) / n_ring
            a1 = (2.0 * math.pi * (i + 1)) / n_ring
            rf = [
                (r_inner * math.cos(a0), cy + r_inner * math.sin(a0), z_f),
                (r_outer * math.cos(a0), cy + r_outer * math.sin(a0), z_f),
                (r_outer * math.cos(a1), cy + r_outer * math.sin(a1), z_f),
                (r_inner * math.cos(a1), cy + r_inner * math.sin(a1), z_f),
            ]
            rb = [(p[0], p[1], z_b) for p in rf]
            m_rgb.add_frustum(rf, rb, cap0=False, cap1=True)
        panel_meshes.append(m_rgb)

    # --- Stand Assembly ---
    m_base = MeshData("Stand_Base", material_index=1)
    stand_depth = min(0.26, max(0.16, total_d - sagitta))
    z_base_rear = stand_rear_z
    z_base_front = min(sagitta - 0.002, z_base_rear + stand_depth)

    if spec.stand_style == "v-leg":
        leg_spread = min(0.32, max(0.18, width_m * 0.26))
        hub_w = 0.065
        hub_z0, hub_z1 = z_base_rear + 0.010, z_base_rear + 0.080
        m_base.add_box(-hub_w, hub_w, 0.0, 0.014, hub_z0, hub_z1)
        for sign in (-1.0, 1.0):
            r_hub = [
                (sign * 0.015, 0.0, hub_z0 + 0.015),
                (sign * 0.055, 0.0, hub_z0 + 0.015),
                (sign * 0.055, 0.013, hub_z0 + 0.015),
                (sign * 0.015, 0.013, hub_z0 + 0.015),
            ]
            r_tip = [
                (sign * (leg_spread - 0.018), 0.0, z_base_front),
                (sign * leg_spread, 0.0, z_base_front),
                (sign * leg_spread, 0.008, z_base_front),
                (sign * (leg_spread - 0.018), 0.008, z_base_front),
            ]
            if sign < 0:
                r_hub = list(reversed(r_hub))
                r_tip = list(reversed(r_tip))
            m_base.add_frustum(r_hub, r_tip, cap0=True, cap1=True)
    else:
        half_w = min(0.20, max(0.11, width_m * 0.18))
        ch = 0.014
        h_base, h_top = (0.005, 0.007) if spec.stand_style == "l-minimal" else (0.0065, 0.0095)

        def slab_loop(y: float, inset: float) -> list[Vec3]:
            hw = half_w - inset
            zf = z_base_front - inset
            zr = z_base_rear + inset
            c = max(0.003, ch - inset * 0.5)
            return [
                (-hw + c, y, zf),
                (hw - c, y, zf),
                (hw, y, zf - c),
                (hw, y, zr + c),
                (hw - c, y, zr),
                (-hw + c, y, zr),
                (-hw, y, zr + c),
                (-hw, y, zf - c),
            ]

        m_base.add_frustum(slab_loop(0.0, 0.002), slab_loop(h_base, 0.0), cap0=True, cap1=False)
        m_base.add_frustum(slab_loop(h_base, 0.0), slab_loop(h_top, 0.004), cap0=False, cap1=True)

    # Stand pillar with cable passthrough hole
    m_pillar = MeshData("Stand_Pillar", material_index=5)
    y_bot = 0.009
    y_vesa = default_bottom_y + panel_h * 0.50
    y_top = default_bottom_y + panel_h * 0.60
    y_hole_bot = min(y_bot + 0.052, y_vesa * 0.30)
    y_hole_top = min(y_hole_bot + 0.065, y_vesa * 0.62)

    col_hw_bot = 0.054 if spec.stand_style != "l-minimal" else 0.044
    col_hw_top = 0.045 if spec.stand_style != "l-minimal" else 0.042
    col_thick = 0.046 if spec.stand_style != "l-minimal" else 0.012
    z_col_rear_bot = z_base_rear + 0.012
    z_col_rear_top = max(
        z_base_rear,
        min(panel_rear_z - col_thick - 0.018, z_base_rear + 0.038),
    )

    def col_ring(x0: float, x1: float, y: float) -> list[Vec3]:
        t = (y - y_bot) / max(0.01, y_top - y_bot)
        zr = z_col_rear_bot + (z_col_rear_top - z_col_rear_bot) * t
        zf = zr + col_thick
        return [(x0, y, zf), (x1, y, zf), (x1, y, zr), (x0, y, zr)]

    def hw_at(y: float) -> float:
        t = (y - y_bot) / max(0.01, y_top - y_bot)
        return col_hw_bot + (col_hw_top - col_hw_bot) * t

    hole_hw = col_hw_bot * 0.36
    m_pillar.add_frustum(col_ring(-hw_at(y_bot), hw_at(y_bot), y_bot), col_ring(-hw_at(y_hole_bot), hw_at(y_hole_bot), y_hole_bot))
    m_pillar.add_frustum(col_ring(-hw_at(y_hole_bot), -hole_hw, y_hole_bot), col_ring(-hw_at(y_hole_top), -hole_hw, y_hole_top), cap0=False, cap1=False)
    m_pillar.add_frustum(col_ring(hole_hw, hw_at(y_hole_bot), y_hole_bot), col_ring(hole_hw, hw_at(y_hole_top), y_hole_top), cap0=False, cap1=False)
    m_pillar.add_frustum(col_ring(-hw_at(y_hole_top), hw_at(y_hole_top), y_hole_top), col_ring(-hw_at(y_top), hw_at(y_top), y_top))

    # Stand neck bracket connecting pillar to VESA mount
    m_neck = MeshData("Stand_NeckBracket", material_index=5)
    t_vesa = (y_vesa - y_bot) / max(0.01, y_top - y_bot)
    z_col_front = z_col_rear_bot + (z_col_rear_top - z_col_rear_bot) * t_vesa + col_thick - 0.004
    z_vesa_back = panel_rear_z + 0.001
    if z_vesa_back > z_col_front + 0.005:
        r_p = [
            (-0.036, y_vesa - 0.034, z_col_front),
            (0.036, y_vesa - 0.034, z_col_front),
            (0.036, y_vesa + 0.034, z_col_front),
            (-0.036, y_vesa + 0.034, z_col_front),
        ]
        r_v = [
            (-0.044, y_vesa - 0.044, z_vesa_back),
            (0.044, y_vesa - 0.044, z_vesa_back),
            (0.044, y_vesa + 0.044, z_vesa_back),
            (-0.044, y_vesa + 0.044, z_vesa_back),
        ]
        m_neck.add_frustum(r_p, r_v, cap0=True, cap1=True)

    stand_meshes = [m_base, m_pillar, m_neck] if m_neck.positions else [m_base, m_pillar]
    return materials, panel_meshes, stand_meshes, default_bottom_y


# ---------------------------------------------------------------------------
# Stage 3: glTF 2.0 (.glb) binary serializer
# ---------------------------------------------------------------------------
def export_glb(
    output_path: Path,
    root_name: str,
    materials: list[dict[str, Any]],
    panel_meshes: list[MeshData],
    stand_meshes: list[MeshData],
    panel_y_offset: float,
) -> dict[str, Vec3]:
    bin_chunks = bytearray()
    buffer_views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    gltf_meshes: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []

    def append_bytes(data: bytes, target: int | None = None) -> int:
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        offset = len(bin_chunks)
        bin_chunks.extend(data)
        bv: dict[str, Any] = {"buffer": 0, "byteOffset": offset, "byteLength": len(data)}
        if target is not None:
            bv["target"] = target
        idx = len(buffer_views)
        buffer_views.append(bv)
        return idx

    def add_mesh(m: MeshData) -> int:
        pos_bytes = bytearray()
        nrm_bytes = bytearray()
        xs, ys, zs = [], [], []
        for x, y, z in m.positions:
            pos_bytes.extend(struct.pack("<fff", x, y, z))
            xs.append(x)
            ys.append(y)
            zs.append(z)
        for nx, ny, nz in m.normals:
            nrm_bytes.extend(struct.pack("<fff", nx, ny, nz))

        use_u32 = len(m.positions) > 65535
        idx_fmt = "<I" if use_u32 else "<H"
        idx_comp = 5125 if use_u32 else 5123
        idx_bytes = bytearray()
        for val in m.indices:
            idx_bytes.extend(struct.pack(idx_fmt, val))

        bv_pos = append_bytes(bytes(pos_bytes), target=34962)
        bv_nrm = append_bytes(bytes(nrm_bytes), target=34962)
        bv_idx = append_bytes(bytes(idx_bytes), target=34963)

        acc_pos = len(accessors)
        accessors.append(
            {
                "bufferView": bv_pos,
                "componentType": 5126,
                "count": len(m.positions),
                "type": "VEC3",
                "min": [min(xs), min(ys), min(zs)],
                "max": [max(xs), max(ys), max(zs)],
            }
        )
        acc_nrm = len(accessors)
        accessors.append({"bufferView": bv_nrm, "componentType": 5126, "count": len(m.normals), "type": "VEC3"})
        acc_idx = len(accessors)
        accessors.append({"bufferView": bv_idx, "componentType": idx_comp, "count": len(m.indices), "type": "SCALAR"})

        mesh_idx = len(gltf_meshes)
        gltf_meshes.append(
            {
                "name": m.name,
                "primitives": [
                    {
                        "attributes": {"POSITION": acc_pos, "NORMAL": acc_nrm},
                        "indices": acc_idx,
                        "material": m.material_index,
                    }
                ],
            }
        )
        return mesh_idx

    panel_children: list[int] = []
    stand_children: list[int] = []
    nodes.append({"name": root_name, "children": [1, 2]})
    nodes.append({"name": "PanelAssembly", "translation": [0.0, panel_y_offset, 0.0], "children": panel_children})
    nodes.append({"name": "StandAssembly", "children": stand_children})

    for m in panel_meshes:
        m_idx = add_mesh(m)
        panel_children.append(len(nodes))
        nodes.append({"name": m.name, "mesh": m_idx})

    for m in stand_meshes:
        m_idx = add_mesh(m)
        stand_children.append(len(nodes))
        nodes.append({"name": m.name, "mesh": m_idx})

    while len(bin_chunks) % 4 != 0:
        bin_chunks.append(0)

    doc = {
        "asset": {"version": "2.0", "generator": "ScreenCheck Generalized Monitor GLB Pipeline"},
        "scene": 0,
        "scenes": [{"name": f"{root_name}_Scene", "nodes": [0]}],
        "nodes": nodes,
        "meshes": gltf_meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_chunks)}],
    }

    json_bytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_chunks)
    glb = bytearray()
    glb.extend(struct.pack("<4sII", b"glTF", 2, total_len))
    glb.extend(struct.pack("<I4s", len(json_bytes), b"JSON"))
    glb.extend(json_bytes)
    glb.extend(struct.pack("<I4s", len(bin_chunks), b"BIN\x00"))
    glb.extend(bin_chunks)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(bytes(glb))

    def bounds(meshes: list[MeshData], y_off: float) -> tuple[Vec3, Vec3]:
        xs = [p[0] for m in meshes for p in m.positions]
        ys = [p[1] + y_off for m in meshes for p in m.positions]
        zs = [p[2] for m in meshes for p in m.positions]
        return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))

    p_min, p_max = bounds(panel_meshes, panel_y_offset)
    s_min, s_max = bounds(stand_meshes, 0.0)
    a_min = (min(p_min[0], s_min[0]), min(p_min[1], s_min[1]), min(p_min[2], s_min[2]))
    a_max = (max(p_max[0], s_max[0]), max(p_max[1], s_max[1]), max(p_max[2], s_max[2]))
    return {
        "panel_size_m": (p_max[0] - p_min[0], p_max[1] - p_min[1], p_max[2] - p_min[2]),
        "total_size_m": (a_max[0] - a_min[0], a_max[1] - a_min[1], a_max[2] - a_min[2]),
    }


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------
def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Search monitor specs by model number and generate an AR-ready 1:1 .glb file."
    )
    p.add_argument("model", help='Monitor model number, e.g. "LG 39GX950B" or "Dell U2723QE"')
    p.add_argument("--refresh", action="store_true", help="Bypass scripts/monitor_specs.json cache")
    p.add_argument(
        "--gemini-model",
        default=os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL),
        help=f"Gemini API model ID for spec lookup (default: {DEFAULT_GEMINI_MODEL})",
    )
    p.add_argument("--url", help="Optional direct https:// spec page URL to parse")
    p.add_argument("--spec-json", help="Optional local JSON file with monitor spec overrides")
    p.add_argument("--save-spec", action="store_true", help="Save resolved spec into scripts/monitor_specs.json")
    p.add_argument("--output", help="Explicit output .glb path (default: public/models/<slug>.glb)")
    p.add_argument("--diagonal", type=float, help="Override diagonal size in inches")
    p.add_argument("--aspect", choices=list(ASPECT_RATIOS.keys()), help="Override aspect ratio")
    p.add_argument("--curvature", type=float, help="Override curvature radius in mm (0 for flat)")
    p.add_argument("--width-mm", type=float, help="Override overall width in mm")
    p.add_argument("--panel-height-mm", type=float, help="Override panel-only height in mm")
    p.add_argument("--panel-depth-mm", type=float, help="Override panel-only depth in mm")
    p.add_argument("--total-depth-mm", type=float, help="Override total depth with stand in mm")
    p.add_argument("--min-height-mm", type=float, help="Override lowest height with stand in mm")
    p.add_argument("--max-height-mm", type=float, help="Override highest height with stand in mm")
    p.add_argument("--stand-style", choices=STAND_STYLES, help="Override stand geometry style")
    p.add_argument("--rear-accent", choices=REAR_ACCENTS, help="Override rear RGB accent style")
    p.add_argument("--chassis-finish", choices=FINISHES, help="Override chassis material finish")
    p.add_argument("--stand-finish", choices=FINISHES, help="Override stand material finish")
    return p


def run_pipeline(argv: Sequence[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    raw: dict[str, Any] = {}

    # 1. Local verified registry
    if not args.refresh and not args.url and not args.spec_json:
        cached = find_in_registry(args.model)
        if cached:
            raw.update(cached)

    # 2. Direct spec page URL
    if args.url:
        raw.update(fetch_spec_from_url(args.url, args.model))

    # 3. Sanctioned live web search APIs (if still unresolved)
    if not raw and not args.spec_json:
        api_res = search_spec_via_search_api(args.model, args.gemini_model)
        if api_res:
            raw.update(api_res)

    # 4. Local spec JSON file
    if args.spec_json:
        json_data = json.loads(Path(args.spec_json).read_text(encoding="utf-8"))
        if isinstance(json_data, dict):
            raw.update(json_data)
            raw.setdefault("source", f"JSON ({Path(args.spec_json).name})")

    # 5. Explicit CLI overrides
    cli_map = {
        "diagonal_in": args.diagonal,
        "aspect": args.aspect,
        "curvature_r_mm": args.curvature,
        "width_mm": args.width_mm,
        "panel_height_mm": args.panel_height_mm,
        "panel_depth_mm": args.panel_depth_mm,
        "total_depth_mm": args.total_depth_mm,
        "min_height_mm": args.min_height_mm,
        "max_height_mm": args.max_height_mm,
        "stand_style": args.stand_style,
        "rear_accent": args.rear_accent,
        "chassis_finish": args.chassis_finish,
        "stand_finish": args.stand_finish,
    }
    for k, v in cli_map.items():
        if v is not None:
            raw[k] = v

    spec, inferred = complete_spec_geometry(args.model, raw)
    if args.save_spec:
        save_to_registry(spec)

    materials, panel_meshes, stand_meshes, panel_y = build_monitor_scene(spec)
    out_path = safe_output_path(DEFAULT_OUTPUT_DIR, spec.slug, args.output)
    root_name = re.sub(r"[^A-Za-z0-9_]+", "_", spec.model).strip("_") or spec.slug
    stats = export_glb(out_path, root_name, materials, panel_meshes, stand_meshes, panel_y)

    verts = sum(len(m.positions) for m in panel_meshes + stand_meshes)
    tris = sum(len(m.indices) // 3 for m in panel_meshes + stand_meshes)
    pw, ph, pd = stats["panel_size_m"]
    tw, th, td = stats["total_size_m"]
    curve_label = f"{int(spec.curvature_r_mm)}R" if spec.curvature_r_mm else "flat"

    print(f"Model:      {spec.model} ({spec.diagonal_in:.0f}\" {spec.aspect}, {curve_label})")
    print(f"Source:     {spec.source}")
    if inferred:
        print(f"Inferred:   {', '.join(inferred)} (pass CLI flags or set GEMINI_API_KEY / TAVILY_API_KEY / BRAVE_API_KEY for live lookup)")
    print(f"Output:     {out_path} ({out_path.stat().st_size / 1024:.1f} KB, {verts} verts, {tris} tris)")
    print(f"Panel-only: {pw*1000:.1f} x {ph*1000:.1f} x {pd*1000:.1f} mm")
    print(f"With stand: {tw*1000:.1f} x {th*1000:.1f} x {td*1000:.1f} mm  [stand={spec.stand_style}, rear={spec.rear_accent}]")

    # Ready-to-paste ScreenCheck preset snippet
    default_curve = f"'{curve_label}'" if curve_label in ("flat", "1800R", "1500R", "1000R") else "'flat'"
    print("\nScreenCheck MONITOR_PRESETS snippet (src/domain/monitors.ts):")
    print(
        f"  Object.freeze({{ id: '{spec.slug}', label: '{spec.model}', "
        f"diagonalInches: {int(round(spec.diagonal_in))}, aspect: '{spec.aspect}', "
        f"defaultCurvature: {default_curve}, modelUrl: '/models/{spec.slug}.glb' }}),"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(run_pipeline())
