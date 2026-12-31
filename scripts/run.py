#!/usr/bin/env python3
"""Update league data, and watch any match that is being played right now.

Every run does one full update (update_data.py) and publishes it. If a match kicked off
in the last 4 hours (or kicks off within 5 minutes) and has no result yet, the run stays
on and checks SPL every 30 seconds. As soon as SPL marks the match finished, it pulls the
score and goalscorers and publishes them straight away, then keeps watching any other
live match. Until then every goal is published as the match's "live" score (Full time graphic only).

GitHub's timer can't be trusted: it is set to 10 minutes but has left gaps of up to 14
hours (on 31 Dec 2026 nothing ran between 11:24 and 18:45 Riyadh time, so full time was
missed). So a run that sees a match within the next AHEAD hours stays on until it is over,
and a run that reaches its time limit starts the next one itself (`run.py --handoff`, the
last step of the workflow, also after an error). The timer only has to work once in AHEAD.
"""
import json, os, subprocess, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

sys.path.insert(0, "scripts")
import update_data as U  # noqa: E402

RIYADH = timezone(timedelta(hours=3))
START = time.time()
MAX_SECONDS = 5 * 3600 + 20 * 60  # stay under the job's time limit
AHEAD = timedelta(hours=18)  # wait for matches this far ahead (longest timer gap seen: 13.8 h)
AFTER = timedelta(hours=4)   # keep looking for a result this long after kick-off
REFRESH = 30 * 60            # while waiting, do a full update this often (moved kick-offs, late scorers)


def now():
    return datetime.now(timezone.utc)


def git(*a, check=False):
    return subprocess.run(["git", *a], check=check).returncode


def publish():
    if git("diff", "--quiet", "--", U.PATH) != 0:
        git("add", U.PATH, check=True)
        git("commit", "-q", "-m", f"Update data (auto, {now().strftime('%Y-%m-%dT%H:%MZ')})", check=True)
    elif git("diff", "--quiet", "origin/main", "HEAD", "--", U.PATH) == 0:  # else: an earlier push failed, try again
        print("Nothing to publish")
        return False
    for i in range(4):
        git("pull", "-q", "--rebase", "-X", "theirs", "origin", "main")
        if git("push", "-q", "origin", "main") == 0:
            print("Published")
            return True
        time.sleep(5 * (i + 1))
    print("Push failed")
    return False


def update():
    try:
        U.main()
    except Exception as e:  # keep watching even if one fetch fails
        print("update failed:", e)
        return False
    return publish()


def kickoff(m):
    try:
        return datetime.fromisoformat(f"{m['date']}T{m['time']}:00").replace(tzinfo=RIYADH)
    except Exception:
        return None


def open_matches(ahead):
    """Matches without a result that kicked off in the last AFTER hours or kick off within `ahead`."""
    d = json.load(open(U.PATH, encoding="utf-8"))
    t = now()
    out = []
    for m in d["matches"]:
        ko = kickoff(m)
        if ko and ko - ahead <= t <= ko + AFTER and m.get("hs") is None:
            out.append(m)
    return out


def live_targets():
    return open_matches(timedelta(minutes=5))


_md = {}


def spl_matches(mws):
    """{(home, away): SPL match} for the given matchweeks (one request per matchweek)."""
    if not _md:
        for md in U.get("/matchdays")["matchdays"]:
            try:
                _md[int(str(md.get("name", "")).split()[-1])] = md["matchSetId"]
            except Exception:
                pass
    out = {}
    for mw in mws:
        sid = _md.get(mw)
        if not sid:
            continue
        for am in U.get("/matches?matchDayId=" + urllib.parse.quote(sid, safe="")).get("matches") or []:
            out[(U.tid(am.get("home")), U.tid(am.get("away")))] = am
    return out


def update_live(spl):
    """Publish the score so far when a goal goes in (or a match kicks off)."""
    d = json.load(open(U.PATH, encoding="utf-8"))
    changed = [m for m in d["matches"] if (m["home"], m["away"]) in spl and U.set_live(m, spl[(m["home"], m["away"])], now())]
    if changed:
        note = ", ".join(f"{m['id']} {m['live']['hs']}-{m['live']['as']}" if m.get("live") else m["id"] for m in changed)
        d["sync"] = {"at": now().strftime("%Y-%m-%dT%H:%M:%SZ"), "note": f"live: {note} (auto)"}
        json.dump(d, open(U.PATH, "w", encoding="utf-8"), ensure_ascii=False)
        print("Live:", note)
        publish()


def main():
    update()
    last = time.time()
    while time.time() - START < MAX_SECONDS:
        targets = live_targets()
        if time.time() - last > REFRESH:
            update()
            last = time.time()
            continue
        if not targets:
            coming = open_matches(AHEAD)
            if not coming:
                print("No match in play or coming up; done")
                return
            ko = min(kickoff(m) for m in coming)
            print(now().strftime("%H:%M"), "waiting for the match at", ko.strftime("%a %H:%M"), "Riyadh")
            left = (ko - timedelta(minutes=5) - now()).total_seconds()
            time.sleep(max(5, min(left, 600)))
            continue
        names = ", ".join(f"{m['home']}-{m['away']}" for m in targets)
        try:
            spl = spl_matches({m["mw"] for m in targets})
        except Exception as e:
            print("status check failed:", e)
            spl = {}
        done = {p for p, am in spl.items() if am.get("status") == "FINISHED"}
        hit = [m for m in targets if (m["home"], m["away"]) in done]
        if hit:
            print("Full time:", ", ".join(f"{m['home']}-{m['away']}" for m in hit))
            time.sleep(20)  # let SPL finish writing the goal list
            update()
            last = time.time()
            if any(m["id"] in {x["id"] for x in live_targets()} for m in hit):
                time.sleep(90)  # result not in the feed yet; try again shortly
        else:
            print(now().strftime("%H:%M"), "watching:", names)
            try:
                update_live(spl)
            except Exception as e:
                print("live score failed:", e)
            time.sleep(30)
    print("Time limit reached")


def handoff():
    """Start the next run if a match is on or coming up, so watching never depends on GitHub's timer."""
    if not open_matches(AHEAD):
        print("Nothing to watch; no handoff")
        return
    time.sleep(60)  # a run that keeps crashing must not restart in a tight loop
    url = f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/actions/workflows/update-data.yml/dispatches"
    for i in range(5):
        try:
            req = urllib.request.Request(url, data=b'{"ref":"main"}', method="POST", headers={
                "Authorization": "Bearer " + os.environ["GH_TOKEN"], "Accept": "application/vnd.github+json"})
            with urllib.request.urlopen(req, timeout=30):
                print("Next run started")
                return
        except Exception as e:
            print("handoff failed:", e)
            time.sleep(20 * (i + 1))
    sys.exit("Could not start the next run")


if __name__ == "__main__":
    handoff() if "--handoff" in sys.argv else main()
