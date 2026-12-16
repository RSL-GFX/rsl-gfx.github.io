#!/usr/bin/env python3
"""Update league data, and watch any match that is being played right now.

Every run does one full update (update_data.py) and publishes it. If a match kicked off
in the last 3 hours (or kicks off within 5 minutes) and has no result yet, the run stays
on and checks SPL every 30 seconds. As soon as SPL marks the match finished, it pulls the
score and goalscorers and publishes them straight away, then keeps watching any other
live match. Runs start every 10 minutes, so even when GitHub skips some, one is watching.
"""
import json, subprocess, sys, time, urllib.parse
from datetime import datetime, timedelta, timezone

sys.path.insert(0, "scripts")
import update_data as U  # noqa: E402

RIYADH = timezone(timedelta(hours=3))
START = time.time()
MAX_SECONDS = 5 * 3600 + 20 * 60  # stay under the job's time limit


def now():
    return datetime.now(timezone.utc)


def git(*a, check=False):
    return subprocess.run(["git", *a], check=check).returncode


def publish():
    if git("diff", "--quiet", "--", U.PATH) == 0:
        print("Nothing to publish")
        return False
    git("add", U.PATH, check=True)
    git("commit", "-q", "-m", f"Update data (auto, {now().strftime('%Y-%m-%dT%H:%MZ')})", check=True)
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


def live_targets():
    d = json.load(open(U.PATH, encoding="utf-8"))
    t = now()
    out = []
    for m in d["matches"]:
        ko = kickoff(m)
        if ko and ko - timedelta(minutes=5) <= t <= ko + timedelta(hours=3) and m.get("hs") is None:
            out.append(m)
    return out


_md = {}


def finished_pairs(mws):
    """(home, away) pairs SPL marks finished, for the given matchweeks (one request per matchweek)."""
    if not _md:
        for md in U.get("/matchdays")["matchdays"]:
            try:
                _md[int(str(md.get("name", "")).split()[-1])] = md["matchSetId"]
            except Exception:
                pass
    done = set()
    for mw in mws:
        sid = _md.get(mw)
        if not sid:
            continue
        for am in U.get("/matches?matchDayId=" + urllib.parse.quote(sid, safe="")).get("matches") or []:
            if am.get("status") == "FINISHED":
                done.add((U.tid(am.get("home")), U.tid(am.get("away"))))
    return done


def main():
    update()
    while time.time() - START < MAX_SECONDS:
        targets = live_targets()
        if not targets:
            print("No match in play; done")
            return
        names = ", ".join(f"{m['home']}-{m['away']}" for m in targets)
        try:
            done = finished_pairs({m["mw"] for m in targets})
        except Exception as e:
            print("status check failed:", e)
            done = set()
        hit = [m for m in targets if (m["home"], m["away"]) in done]
        if hit:
            print("Full time:", ", ".join(f"{m['home']}-{m['away']}" for m in hit))
            time.sleep(20)  # let SPL finish writing the goal list
            update()
            if any(m["id"] in {x["id"] for x in live_targets()} for m in hit):
                time.sleep(90)  # result not in the feed yet; try again shortly
        else:
            print(now().strftime("%H:%M"), "watching:", names)
            time.sleep(30)
    print("Time limit reached")


if __name__ == "__main__":
    main()
