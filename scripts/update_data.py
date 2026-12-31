#!/usr/bin/env python3
"""Refresh data/league.json from the official SPL data API (api-sdp.spl.com.sa).

Runs on GitHub Actions (see .github/workflows/update-data.yml), so no laptop is needed.
Updates: results, kick-off dates/times, goalscorers (English + Arabic), the league table,
top scorers and top assists. Everything else in league.json (teams, venues, settings,
clean sheets, any scorer text that the API can't confirm) is kept as it is.
"""
import json, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

SEASON = "spl::Football_Season::3677a75aaa514e43b2840e7fa367c91d"
BASE = "https://api-sdp.spl.com.sa/v1/spl/football/seasons/" + urllib.parse.quote(SEASON, safe="")
PATH = "data/league.json"
RIYADH = timezone(timedelta(hours=3))
MAX_NEW_DATES = 18  # two matchweeks; more date-only changes than this in one go are not believed

# SPL team short names / acronyms -> studio ids
NAME = {"al khaleej": "kha", "al hazem": "haz", "al riyadh": "riy", "al qadsiah": "qad", "al nassr": "nas",
        "al kholood": "kho", "abha": "abh", "al ittihad": "itt", "diriyah": "dir", "neom sc": "neo", "neom": "neo",
        "al shabab": "sha", "al ahli": "ahl", "al taawoun": "taa", "al ettifaq": "ett", "al fayha": "fay",
        "al faisaly": "fai", "al hilal": "hil", "al fateh": "fat"}
ACR = {"KLJ": "kha", "HAZ": "haz", "RIY": "riy", "QAD": "qad", "NAS": "nas", "KLD": "kho", "ABH": "abh",
       "ITT": "itt", "DIR": "dir", "NEO": "neo", "SHB": "sha", "AHL": "ahl", "TWN": "taa", "ETT": "ett",
       "FYH": "fay", "FSL": "fai", "HIL": "hil", "FAT": "fat"}


def get(path, locale="en-GB", tries=3):
    sep = "&" if "?" in path else "?"
    url = f"{BASE}{path}{sep}locale={locale}"
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (rsl-gfx data bot)",
                                                       "Accept": "application/json",
                                                       "Origin": "https://www.spl.com.sa",
                                                       "Referer": "https://www.spl.com.sa/"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:
            if i == tries - 1:
                raise RuntimeError(f"GET {url}: {e}")
            time.sleep(3 * (i + 1))


def tid(team):
    if not team:
        return None
    return NAME.get((team.get("shortName") or "").strip().lower()) or ACR.get(team.get("acronymName") or "")


def scorer_lines(side):
    """One line per goal: 'Name 45+2 (P)', sorted by minute."""
    out = []
    for p in side.get("scores") or []:
        name = (p.get("displayName") or p.get("shortName") or p.get("shirtName") or "").strip()
        for e in p.get("events") or []:
            t = e.get("type") or ""
            if "goal" not in t:
                continue
            mins, add = int(e.get("time") or 0), int(e.get("additionalTime") or 0)
            minute = f"{mins}+{add}" if add else f"{mins}"
            suf = " (P)" if t == "penalty-goal" else " (OG)" if t == "own-goal" else ""
            out.append(((mins, add), f"{name} {minute}{suf}"))
    out.sort(key=lambda x: x[0])
    return [l for _, l in out]


def nlines(s):
    return len([l for l in str(s or "").split("\n") if l.strip()])


NOT_LIVE = re.compile(r"FINISH|SCHED|UPCOMING|NOT|PRE|FIXTURE|POSTPON|CANCEL|ABANDON|SUSPEND|TB[CDA]", re.I)


def set_live(m, am, now):
    """Keep m["live"] = the score and scorers so far while a match is being played. True if it changed.

    It is a field of its own: hs/as stay empty until full time, so the table, the results and the
    fixtures never count a match that isn't over.
    """
    old = m.get("live")
    try:
        ko = datetime.fromisoformat(f"{m['date']}T{m['time']}:00").replace(tzinfo=RIYADH)
    except Exception:
        ko = None
    st = str(am.get("status") or "")
    if st == "FINISHED" and m.get("hs") is None and old:
        return False  # keep showing it until the final result is in
    if m.get("hs") is not None or not ko or not ko <= now <= ko + timedelta(hours=4) or not st or NOT_LIVE.search(st):
        m.pop("live", None)
        return old is not None
    score = [am.get("providerHomeScore"), am.get("providerAwayScore")]
    if None in score:
        score = [am.get("homeScorePush"), am.get("awayScorePush")]
    new = dict(old or {})
    if None not in score:
        new["hs"], new["as"] = int(score[0]), int(score[1])
    same = old and (old["hs"], old["as"]) == (new.get("hs"), new.get("as"))
    if not (same and nlines(old["homeScorers"]) == old["hs"] and nlines(old["awayScorers"]) == old["as"]) or None in score:
        en = ar = {}
        try:
            mid = urllib.parse.quote(am["matchId"], safe="")
            en, ar = get(f"/matches/{mid}/header", tries=1), get(f"/matches/{mid}/header", "ar-SA", tries=1)
        except Exception as e:
            print("live scorers skipped", m["id"], e)
        for side, g in (("home", "hs"), ("away", "as")):
            for f, src in ((side + "Scorers", en), (side + "ScorersAr", ar)):
                lines = scorer_lines(src.get(side) or {})
                if None in score and f == side + "Scorers":
                    new[g] = len(lines) if src else new.get(g, 0)
                if src or not same:  # the goal may reach the list a little later than the score
                    new[f] = "\n".join(lines) if len(lines) <= new[g] else ""
    print("live", m["id"], st, "provider", am.get("providerHomeScore"), am.get("providerAwayScore"),
          "push", am.get("homeScorePush"), am.get("awayScorePush"), "->", new["hs"], new["as"])
    m["live"] = new
    return new != old


def main():
    d = json.load(open(PATH, encoding="utf-8"))
    before = json.dumps(d, ensure_ascii=False, sort_keys=True)
    by_pair = {(m["home"], m["away"]): m for m in d["matches"]}
    now = datetime.now(timezone.utc)
    log = []

    # 1. Fixtures and results, matchday by matchday
    mds = get("/matchdays")["matchdays"]
    api_matches = []
    for md in mds:
        res = get("/matches?matchDayId=" + urllib.parse.quote(md["matchSetId"], safe=""))
        api_matches += res.get("matches") or []
    new_dates = []  # new date from SPL, kick-off time not announced yet
    for am in api_matches:
        h, a = tid(am.get("home")), tid(am.get("away"))
        m = by_pair.get((h, a))
        if not m:
            continue
        am["_m"] = m
        if am.get("matchDateUtc") and not am.get("isUnknownKickOffTime"):
            dt = datetime.fromisoformat(am["matchDateUtc"].replace("Z", "+00:00")).astimezone(RIYADH)
            ds, ts = dt.strftime("%Y-%m-%d"), dt.strftime("%H:%M")
            if (m.get("date"), m.get("time")) != (ds, ts):
                log.append(f"time {m['id']}: {m.get('date')} {m.get('time')} -> {ds} {ts}")
                m["date"], m["time"] = ds, ts
        elif am.get("matchDateUtc") and m.get("hs") is None:
            ds = datetime.fromisoformat(am["matchDateUtc"].replace("Z", "+00:00")).astimezone(RIYADH).strftime("%Y-%m-%d")
            if m.get("date") != ds:
                new_dates.append((m, ds))
        if am.get("status") == "FINISHED":
            hs, as_ = am.get("providerHomeScore"), am.get("providerAwayScore")
            if hs is None:
                hs, as_ = am.get("homeScorePush"), am.get("awayScorePush")
            if hs is not None and as_ is not None and (m.get("hs"), m.get("as")) != (hs, as_):
                log.append(f"result {m['id']}: {hs}-{as_}")
                m["hs"], m["as"] = int(hs), int(as_)

    if len(new_dates) <= MAX_NEW_DATES:
        for m, ds in new_dates:
            log.append(f"date {m['id']}: {m.get('date')} -> {ds} (time not announced)")
            m["date"] = ds  # the stored time stays until SPL announces one
    else:
        print(f"{len(new_dates)} date-only changes at once, looks like placeholder data; ignored:",
              ", ".join(f"{m['id']} {ds}" for m, ds in new_dates[:40]))

    # 2. Goalscorers (EN + AR) for played matches that are missing them or finished in the last 4 days
    for am in api_matches:
        m = am.get("_m")
        if not m or am.get("status") != "FINISHED" or m.get("hs") is None:
            continue
        need = False
        for side, g in (("home", m["hs"]), ("away", m["as"])):
            for f in (side + "Scorers", side + "ScorersAr"):
                if g > 0 and nlines(m.get(f)) != g:
                    need = True
                if g == 0 and m.get(f) is None:
                    need = True
        recent = am.get("matchDateUtc") and now - datetime.fromisoformat(am["matchDateUtc"].replace("Z", "+00:00")) < timedelta(days=4)
        if not (need or recent):
            continue
        mid = urllib.parse.quote(am["matchId"], safe="")
        try:
            en, ar = get(f"/matches/{mid}/header"), get(f"/matches/{mid}/header", "ar-SA")
        except Exception as e:
            print("skip scorers", m["id"], e)
            continue
        for side, g in (("home", m["hs"]), ("away", m["as"])):
            for f, src in ((side + "Scorers", en), (side + "ScorersAr", ar)):
                lines = scorer_lines(src.get(side) or {})
                if len(lines) == g:
                    val = "\n".join(lines)
                    if m.get(f) != val:
                        log.append(f"scorers {m['id']} {f}")
                        m[f] = val
        time.sleep(0.3)

    # Matches being played right now
    for am in api_matches:
        if am.get("_m") and set_live(am["_m"], am, now):
            log.append(f"live {am['_m']['id']}")

    # 3. League table (official SPL standings)
    try:
        st = get("/standings")
        rows = []
        for t in st.get("teams") or []:
            s = {x["statsId"]: x.get("statsValue") for x in t.get("stats") or []}
            i = tid(t)
            if not i:
                continue
            rows.append({"id": i, "p": s.get("matches-played"), "w": s.get("win"), "d": s.get("draw"),
                         "l": s.get("lose"), "gf": s.get("goals-for"), "ga": s.get("goals-against"),
                         "pts": s.get("points"), "_r": s.get("rank") or 99})
        if len(rows) == 18 and all(r["p"] is not None for r in rows):
            rows.sort(key=lambda r: r["_r"])
            for r in rows:
                r.pop("_r")
            played = [m["mw"] for m in d["matches"] if m.get("hs") is not None]
            d["official"] = {"mw": max(played) if played else 0, "source": "spl.com.sa (official table)", "rows": rows}
    except Exception as e:
        print("standings skipped:", e)

    # 4. Top scorers and assists (EN + AR names), clean sheets kept as they are
    sc = d.get("scorers") or {}
    for stat, key, field in (("goals", "list", "goals"), ("assists", "assists", "assists")):
        try:
            q = f"/stats/players?teamId=&category=all&role=&direction=desc&orderBy={stat}&page=1&pageNumElement=10"
            en, ar = get(q)["players"], get(q, "ar-SA")["players"]
            arn = {p["playerId"]: p for p in ar}
            lst = []
            for p in en:
                v = next((x.get("statsValue") for x in p["stats"] if x["statsId"] == stat), None)
                pa = arn.get(p["playerId"], {})
                lst.append({"team": tid(p.get("team")), "en": p.get("mediaLastName") or p.get("displayName"),
                            "ar": pa.get("mediaLastName") or pa.get("displayName") or "", field: v})
            vals = [x[field] for x in lst]
            if len(lst) == 10 and all(x["team"] for x in lst) and vals == sorted(vals, reverse=True) and vals[0]:
                sc[key] = lst
        except Exception as e:
            print(stat, "skipped:", e)
    sc["source"] = "spl.com.sa (data API)"
    d["scorers"] = sc

    after = json.dumps(d, ensure_ascii=False, sort_keys=True)
    if after == before:
        print("No changes")
        return
    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    d["scorers"]["at"] = stamp
    d["sync"] = {"at": stamp, "note": ("; ".join(log[:12]) or "Table / leaders refreshed") + " (auto)"}
    json.dump(d, open(PATH, "w", encoding="utf-8"), ensure_ascii=False)
    print("\n".join(log) or "Table / leaders refreshed")


if __name__ == "__main__":
    sys.exit(main())
