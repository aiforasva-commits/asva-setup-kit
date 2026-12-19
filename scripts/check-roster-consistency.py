#!/usr/bin/env python3
"""Compare every live ASVA card and pending draft against the live signatory rosters.

Usage: ASVA_SITE_ORIGIN=... ASVA_AGENT_SECRET=... python3 -I scripts/check-roster-consistency.py [--json out.json]

Rosters fetched live each run:
  ControlAI statement   https://controlai.org/statement (member ids from parliament links)
  Sobel letter to PM    https://images.controlai.com/final%20letter.pdf (needs pdftotext)
  PauseAI PM letter     https://pauseai.uk/api/signatories
  PauseAI DeepMind      https://pauseai.uk/campaigns/dear-sir-demis-2025
  Kill-switch NC53      bills-api.parliament.uk amendment 10034477 sponsors
  x-risk EDMs           oralquestionsandmotions-api.parliament.uk, every motion in
                        TRACKED_EDMS (sponsors and later signers)

It also searches all EDMs tabled since EDM_SCAN_SINCE for superintelligence /
extinction / loss-of-control wording and lists any not yet tracked under
"untracked_edms", so a person can review them and add qualifying ones.
"""
import difflib
import html
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

ORIGIN = os.environ["ASVA_SITE_ORIGIN"].rstrip("/")
SECRET = os.environ["ASVA_AGENT_SECRET"]

# Early day motions that are a qualifying x-risk signal: backing a ban, pause or
# treaty on superintelligent AI. Signing one counts like a ControlAI signature.
# Key: the motion's Id in oralquestionsandmotions-api (not its UIN).
# Add a motion here only after a person has read it and agreed it qualifies.
TRACKED_EDMS = {
    66900: "EDM 1133 Global pause on superintelligent AI (tabled 10 Nov 2026)",
}
# Motions reviewed and judged NOT to qualify, so the scan stops listing them.
REJECTED_EDMS = {}
EDM_SCAN_SINCE = "2024-07-17"
EDM_SCAN_TERMS = ["superintelligent", "superintelligence", "artificial general intelligence",
                  "extinction", "existential", "loss of control", "frontier AI", "AI safety",
                  "artificial intelligence"]
EDM_XRISK = re.compile(r"superintelligen|general intelligence|extinction|existential|loss of control|"
                       r"catastrophic|pause|moratorium|treaty|ban on", re.I)


def fetch(url, auth=False):
    headers = {"User-Agent": "asva-research-scripts/1.0"}
    if auth:
        headers["Authorization"] = f"Bearer {SECRET}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read()


def members():
    out, skip = {}, 0
    while True:
        d = json.loads(fetch(f"https://members-api.parliament.uk/api/Members/Search?House=1&IsCurrentMember=true&skip={skip}&take=20"))
        for it in d["items"]:
            v = it["value"]
            out[v["latestHouseMembership"]["membershipFrom"]] = {"id": v["id"], "name": v["nameDisplayAs"]}
        skip += 20
        if skip >= d["totalResults"]:
            return out


def norm(name):
    name = re.sub(r"\b(The|Rt|Hon|Sir|Dame|Dr|Mr|Mrs|Ms|MP|OBE|CBE|MBE|KC)\b\.?", "", name)
    return re.sub(r"[^a-z]", "", name.lower())


def main():
    mem = members()
    by_id = {v["id"]: c for c, v in mem.items()}
    by_name = {norm(v["name"]): c for c, v in mem.items()}

    cai_html = fetch("https://controlai.org/statement").decode("utf-8", "replace")
    cai = {by_id[int(i)] for i in re.findall(r"members\.parliament\.uk/member/(\d+)", cai_html) if int(i) in by_id}

    with tempfile.TemporaryDirectory() as tmp:
        pdf = os.path.join(tmp, "letter.pdf")
        open(pdf, "wb").write(fetch("https://images.controlai.com/final%20letter.pdf"))
        text = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True).stdout
    sobel = set()
    for line in text.splitlines():
        line = line.strip()
        if line.endswith(" MP"):
            key = norm(line)
            # tolerate small spelling differences in the letter (e.g. Hinchcliff, Duncan Jordan)
            close = difflib.get_close_matches(key, list(by_name), n=1, cutoff=0.88)
            match = by_name.get(key) or (by_name[close[0]] if close else None)
            if match:
                sobel.add(match)
            else:
                print(f"! Sobel letter name not matched to an MP: {line}", file=sys.stderr)

    pause_pm = {p["constituency"] for p in json.loads(fetch("https://pauseai.uk/api/signatories")) if p.get("house") == "commons"}

    demis_txt = html.unescape(re.sub(r"<[^>]+>", "\n", fetch("https://pauseai.uk/campaigns/dear-sir-demis-2025").decode("utf-8", "replace")))
    lines = [l.strip() for l in demis_txt.splitlines() if l.strip()]
    demis = set()
    for i, l in enumerate(lines):
        name = lines[i - 1] if l == "MP" else (l[:-3] if l.endswith(" MP") else None)
        if name and norm(name) in by_name:
            demis.add(by_name[norm(name)])

    ks_json = json.loads(fetch("https://bills-api.parliament.uk/api/v1/Bills/4035/Stages/20525/Amendments/10034477"))
    ks = {by_id[s["memberId"]] for s in ks_json["sponsors"] if s.get("memberId") in by_id}

    edm = {}  # constituency -> list of tracked motion labels signed
    for mid, label in TRACKED_EDMS.items():
        d = json.loads(fetch(f"https://oralquestionsandmotions-api.parliament.uk/EarlyDayMotion/{mid}"))["Response"]
        for sp in d.get("Sponsors") or []:
            if not sp.get("IsWithdrawn") and sp.get("MemberId") in by_id:
                edm.setdefault(by_id[sp["MemberId"]], []).append((mid, label))

    untracked = {}
    for term in EDM_SCAN_TERMS:
        skip = 0
        while True:
            q = urllib.parse.urlencode({"parameters.searchTerm": term, "parameters.tabledStartDate": EDM_SCAN_SINCE,
                                        "parameters.take": 100, "parameters.skip": skip})
            res = json.loads(fetch(f"https://oralquestionsandmotions-api.parliament.uk/EarlyDayMotions/list?{q}"))["Response"]
            for m in res:
                if m["Id"] in TRACKED_EDMS or m["Id"] in REJECTED_EDMS or m.get("AmendmentToMotionId"):
                    continue
                text = f"{m.get('Title', '')} {m.get('MotionText', '')}"
                if re.search(r"\bAI\b|artificial intelligence", text, re.I) and EDM_XRISK.search(text):
                    untracked[m["Id"]] = {"id": m["Id"], "uin": m.get("UIN"), "title": m.get("Title"),
                                          "tabled": (m.get("DateTabled") or "")[:10],
                                          "url": f"https://edm.parliament.uk/early-day-motion/{m['Id']}"}
            skip += 100
            if len(res) < 100 or skip > 1000:
                break

    cards = json.loads(fetch(f"{ORIGIN}/api/current-ratings"))["ratings"]
    pending = {r["constituency"]: r for r in json.loads(fetch(f"{ORIGIN}/api/recommendations/export?status=pending", auth=True))["recommendations"]}

    def expected(c):
        s, a, p, k, e = c in sobel, c in cai, c in pause_pm, c in ks, c in edm
        # The PauseAI DeepMind letter is not a qualifying signal (it is a C on its own),
        # so it never lifts a kill-switch sponsor to A. A tracked x-risk EDM plus any
        # other qualifying signal is A (Steve Darling, Nov 2026); the EDM alone is B
        # (Victoria Collins, who tabled EDM 1133).
        if (s and (a or p)) or (k and (s or a or p or e)) or (e and (s or a or p)):
            return "A"
        if s or a or p or k or e:
            return "B"
        return None

    report = {"rosters": {"controlai": len(cai), "sobel": len(sobel), "pauseai_pm": len(pause_pm), "pauseai_deepmind": len(demis), "kill_switch": len(ks),
                          "xrisk_edms": {label: sum((mid, label) in v for v in edm.values()) for mid, label in TRACKED_EDMS.items()}},
              "grade_mismatch": [], "missing_signature_bullet": [], "snapshot_conflicts": [],
              "untracked_edms": sorted(untracked.values(), key=lambda m: m["tabled"], reverse=True)}
    for c, v in cards.items():
        exp = expected(c)
        if exp and v["grade"] != exp and not (exp == "B" and v["grade"] == "A"):
            report["grade_mismatch"].append({"constituency": c, "mp": v["mp_name"], "live": v["grade"], "expected": exp, "has_pending": c in pending})
        t = " ".join(v["bullets"]).lower()
        srcs = " ".join(s["url"] for s in v["sources"])
        missing = []
        if c in sobel and not ("superintelligen" in t and "letter" in t) and "2098448859659718955" not in srcs and "final%20letter" not in srcs:
            missing.append("sobel letter")
        if c in ks and "kill switch" not in t and "kill-switch" not in t and "10034477" not in srcs:
            missing.append("kill-switch amendment")
        for mid, label in edm.get(c, []):
            if f"early-day-motion/{mid}" not in srcs:
                missing.append(label)
        if missing:
            report["missing_signature_bullet"].append({"constituency": c, "mp": v["mp_name"], "grade": v["grade"], "missing": missing, "has_pending": c in pending})
    for c, r in pending.items():
        t = " | ".join(r["bullets"])
        if r["recommended_grade"] in ("D", "E", "F"):
            continue
        if c in cai and "Not a ControlAI" in t:
            report["snapshot_conflicts"].append({"constituency": c, "mp": r["mp_name"], "draft_says": "not ControlAI", "live_roster": "on ControlAI"})
        if c in pause_pm and ("Not a PauseAI" in t or "or PauseAI signatory" in t):
            report["snapshot_conflicts"].append({"constituency": c, "mp": r["mp_name"], "draft_says": "not PauseAI", "live_roster": "on PauseAI PM letter"})

    if "--json" in sys.argv:
        json.dump(report, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1, ensure_ascii=False)
    print(json.dumps(report, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
