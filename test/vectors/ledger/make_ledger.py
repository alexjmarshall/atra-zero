"""Generate the request ledger's vectors: whole logs a fold must take, and logs it must refuse.

Install rfc8785==0.1.4 and jsonschema==4.25.1. From atra-zero, run:
    python -B test/vectors/ledger/make_ledger.py ../atra-rpg

Written from Part 8 (sections 4, 5, 7, 9, 10, 28, 30, 31, 46 and 47; section 5's malformed message, ruling #29) and Part 4, section 4, at the revision
pinned below, without the engine. Every log is a campaign's store from its first opening: real book
envelopes, chained, and ledger records with the digests, tokens and positions Part 8 gives them.

Each unlawful log is lawful up to `refused.commit`, which breaks `refused.rule`. Where the
specification's own checker folds the same history (design/zero-spec/check_spec.py at the same
revision), it must agree: it takes every commit before that one and refuses that one for that rule.
`refused.also` holds what else the checker finds wrong with the commit. An engine may name any of them.
A rule marked `checker: false` is one the checker's fold doesn't test (Part 8, section 28, names most).
"""

from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import textwrap

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "book"))
from make_book import NONE, ROOT, canonical, draft, present, sha, shown, validator_at  # noqa: E402


REVISION = "3d4a7c4af09a0e81a708036a26cc5b10f17cad1e"
CR = ROOT + "crash:"
CAMPAIGN = "p05"
RELEASE = "ab" * 32
NARRATOR = {"party": "narrator", "campaign": CAMPAIGN}
STEWARD = {"party": "steward", "campaign": CAMPAIGN}
PREPARER = {"party": "preparer", "campaign": CAMPAIGN}
TABLE = {"party": "relay", "player": "alex", "campaign": CAMPAIGN}
SENDERS = {"message": TABLE, "aside": TABLE, "call": NARRATOR, "post": NARRATOR, "next": NARRATOR,
           "session": STEWARD, "release": STEWARD, "acknowledgement": STEWARD, "submission": PREPARER}
def MALFORMED(mark="“"):
    """A malformed message's refused reply (Part 8, section 5; the checker's own shape)."""
    return {"refused": [{"code": "quotation-malformed", "path": "/text", "stands_if": f"A closing mark for the quotation opened with {mark}."}]}


REFUSALS = {"refused": [{"code": "unregistered", "path": "/items/0", "stands_if": "A registered thing."}]}

# id: (the rule, its place in the specification). The text is the checker's own where its fold has the rule.
RULES = {
    "commit-order": ("commit numbers not increasing", "8 §9"),
    "book-gap": ("a gap in the book", "8 §9"),
    "record-schema": ("a record breaking its kind's schema", "8 §9"),
    "record-position": ("a record out of its commit's place", "8 §4"),
    "opening-alone": ("an opening commit holding more than the opening", "8 §9"),
    "batch-unadmitted": ("a batch carrying a token never admitted", "8 §5"),
    "batch-answered": ("a batch written for an answered request", "8 §5"),
    "message-headless": ("a message admitted with neither its batch nor its refusal", "8 §5"),
    "message-refused-apart": ("a message refused apart from its admission", "8 §5"),
    "message-refused-batch": ("a message refused in a commit holding a batch", "8 §5"),
    "admission-twice": ("a second admission for one token", "8 §9"),
    "admission-generation": ("an admission of another generation", "8 §5"),
    "admission-digest": ("an admission whose digest isn't its request's", "8 §4, §28"),
    "receipt-unadmitted": ("a receipt with no admission", "8 §9"),
    "receipt-twice": ("a second receipt for one token", "8 §9"),
    "receipt-generation": ("a receipt of another generation than its admission", "8 §9"),
    "receipt-batches": ("a receipt not naming exactly the batches that carry its token", "8 §9"),
    "submission-run": ("a submission admitted for a run not running", "8 §5"),
    "submission-generation": ("a submission admitted for a run of an earlier generation", "8 §5, §10"),
    "fifth-refusal": ("a fifth refusal without its run's failure in its commit", "8 §7"),
    "next-owner": ("a next's stage owned by no next", "8 §31"),
    "next-refused-late": ("a next refused after its head", "8 §31"),
    "next-second-head": ("a second head for one next", "8 §31"),
    "next-headless": ("a next admitted without its head", "8 §31"),
    "next-no-head": ("a next ended without its own accepted head before it", "8 §31"),
    "next-no-receipt": ("a next's last batch without its receipt", "8 §9"),
    "next-answered-apart": ("a next answered outside its last batch's commit", "8 §9"),
    "next-wait-open": ("a request answered before its wait's settlement was committed", "8 §9"),
    "wait-unadmitted": ("a wait opened with no admission", "8 §9"),
    "wait-twice": ("a wait opened twice for one token", "8 §9"),
    "wait-settled": ("a wait settled that wasn't open", "8 §9"),
    "wait-finding": ("a wait settled found outside its finding's commit", "8 §5"),
    "wait-left": ("a finding leaving a wait on its occasion open", "8 §9"),
    "glance-unanswered": ("a glance settled without its receipt in its commit", "8 §31"),
    "glance-apart": ("a glance answered outside its wait's settlement", "8 §31"),
    "glance-other": ("a glance's answer given to another request", "8 §31"),
    "glance-step": ("a waiting receipt naming another step than its wait's", "8 §31"),
    "glance-finding": ("a found receipt naming other than its finding's entries", "8 §31"),
    "run-life": ("a run started outside the current generation and life", "8 §7"),
    "run-closed": ("a run started for a closed occasion", "8 §7"),
    "run-number": ("a run numbered other than its occasion's failures plus one", "8 §9"),
    "run-running": ("a run started while another of its occasion runs", "8 §9"),
    "run-again": ("a second run of one number not after an interruption", "8 §7"),
    "run-cutoff": ("a rerun with another packet cutoff", "8 §9"),
    "run-ended": ("a run ended that wasn't running", "8 §9"),
    "run-interrupted": ("a run interrupted outside an opening, or in its own life", "8 §7"),
    "run-committed": ("a committed run without its batch, its submission's admission and receipt and its close in one commit", "8 §9"),
    "second-failure": ("a second failure without its empty commit, close and notice in one commit", "8 §9"),
    "exhausted-notice": ("a finding exhausted without its notice in the same commit", "8 §7"),
    "notice-kind": ("an exhausted finding's notice for an occasion that is no finding", "8 §7, §9"),
    "close-twice": ("an occasion closed twice", "8 §7"),
    "close-uncommitted": ("a close with no committed run in its commit", "8 §9"),
    "close-unjustified": ("an empty close with no failures to justify it", "8 §9"),
    "grant-unadmitted": ("a release with no admission", "8 §7"),
    "grant-early": ("a release granted for an occasion not exhausted, or with a number authorised", "8 §9"),
    "grant-second": ("a second release granted while one is unused", "8 §7, §28"),
    "grant-none": ("a run started on no release of its occasion", "8 §9"),
    "grant-unused": ("a number's first run not using its release in its commit", "8 §7"),
    "grant-changed": ("a rerun naming another grant than its number's", "8 §9"),
    "grant-reused": ("a release used again by a rerun", "8 §7"),
    "use-none": ("a release used that was never granted", "8 §7"),
    "use-twice": ("a release used twice", "8 §9"),
    "use-apart": ("a release used outside its run's start", "8 §7"),
    "release-frontier": ("a release not starting at the reader's frontier", "8 §9"),
    "release-still": ("a release not moving the frontier", "8 §10"),
    "release-withheld": ("a withheld event outside its interval", "8 §9"),
    "release-nothing": ("a release of a candidate that doesn't exist", "8 §28"),
    "notice-unraised": ("a notice acknowledged that was never raised", "8 §9"),
    "opening-runs": ("an opening leaving an earlier life's run running", "8 §9"),
    "opening-tails": ("an opening recording a dropped tail without its notice", "8 §9"),
    "opening-notices": ("an opening's notices not one for each of its tails", "8 §9, §47"),
    "opening-order": ("an opening's records out of order", "8 §9, §47"),
    "notice-cause": ("a notice raised whose cause isn't its own record's position", "8 §9"),
    "tail-twice": ("a dropped tail recorded twice", "8 §4, §9"),
    "opening-generation": ("an opening in another generation than the store's", "8 §9"),
    "opening-life": ("an opening not beginning a new life", "8 §9"),
    "generation-order": ("a generation not greater than the one before", "8 §9"),
    "copy-generation": ("a copy recorded in another generation", "8 §10"),
    "copy-order": ("a copy recorded in or before its session's opening's commit", "8 §46"),
    "copy-source": ("a copy holding no session's opening of its generation", "8 §46"),
    "copy-session-batch": ("a copy holding a session's opening that isn't one commit of its admission, receipt and one session entry", "8 §46"),
    "copy-position": ("a copy naming another session than its receipt's batch", "8 §46"),
}
BEYOND = {"admission-digest", "submission-generation", "notice-kind", "release-nothing", "opening-runs", "opening-tails", "tail-twice"}


def clock(seconds):
    return f"2026-12-01T{20 + seconds // 3600:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}Z"


def digest(operation, payload):
    return sha(canonical({"operation": operation, "payload": payload}))


def submission_token(run, ordinal):
    identity = canonical([run["generation"], run["key"], run["n"], run["life"], ordinal])
    return "sub-" + hashlib.sha256(b"atra-zero:submission\0" + identity.encode()).hexdigest()[:60]


# --- A log, and the commits a lawful campaign makes ---------------------------------------------------------------------

class Ref(str):
    """A position still to be known: that of the record tagged with this name."""


def rec(kind, /, tag=None, **fields):
    return {"kind": kind, **fields, **({"#": tag} if tag else {})}


def admission(token, operation, payload, generation=1, **fields):
    return rec("admission", token=token, sender=SENDERS[operation], generation=generation, operation=operation,
               digest=digest(operation, payload), request=payload, **fields)


def receipt(token, answer, generation=1, **fields):
    return rec("receipt", token=token, generation=generation, answer=answer, **fields)


def call(verb, fields, key):
    return draft("call", "narrator", "sealed", NONE, {"verb": verb, "fields": fields}, key=key)


def ret(verb, part, fields, **extra):
    return draft("return", "engine", "sealed", NONE, {"verb": verb, "part": part, "fields": fields, **extra})


def world(what, fields, cls="sealed"):
    return draft("world", "engine", cls, NONE, {"what": what, "fields": fields})


NEXT_CALL = {"to": {"place": "the shop"}, "company": [{"name": "Lienhart"}], "unentered": "none"}
BLOCK = {"day": {"feast": "Wednesday after the Exaltation", "kind": "a working day", "hour": "after Vespers",
                 "weather": "fair"}, "place": "the shop"}
SPAN = {"from": "1495-09-16", "to": "1495-09-18", "line": "Two days at the case."}
WAITING = {"of": ["Gerbott's book"], "outcome": "waiting", "found": "nothing", "took": "a quarter-hour"}
LOOK = {"kind": "an examination", "fields": {"what": ["Gerbott's book"], "who": "Lienhart"}}


def head(scene=0):
    return [call("next", NEXT_CALL, ["z1", "next", scene])]


def refusal():
    return ret("next", "refused", {}, refused={"why": "finding-waiting", "stands_if": "Ask again; the finding comes first."})


def dawn():
    return [ret("next", "span", SPAN)]


def end():
    return [ret("next", "block", BLOCK)]


def waiting_step():
    return [ret("ask", "finding", WAITING)]


class Log:
    """The commits so far. Entries are numbered as they are written; records find their positions when the log is built."""

    def __init__(self, opened=True):
        self.commits, self.seq, self.tokens, self.sessions = [], 0, 0, 0
        self.generation, self.life = 1, 0
        if opened:
            self.open()

    def take(self, entries, *records, token=None, **forced):
        first = self.seq + 1
        self.commits.append({"entries": deepcopy(entries), "records": [deepcopy(r) for r in records], "request": token, **forced})
        self.seq += len(entries)
        return first

    @property
    def now(self):
        return 10 * len(self.commits)

    def token(self, who="narr"):
        self.tokens += 1
        return f"{who}-request-{self.tokens:06d}"

    # The platform's commits
    def open(self, interrupted=(), **fields):
        self.life += 1
        self.take([], rec("opening", **{"generation": self.generation, "life": self.life, "release": RELEASE, **fields}),
                  *(rec("run ended", run=r, outcome="interrupted") for r in interrupted))

    def restore(self, generation):
        """A restored store is a copy through a session's receipt, then its generation record. It can't hold the copy's own record."""
        self.session()
        self.generation = generation
        self.take([], rec("generation", generation=generation, copy="cd" * 32, counter=generation, intent=f"intent-{generation:04d}"))

    # Requests
    def message(self, text="I bar the door.", character=None):
        """A message admitted and written. With `character`, its request is section 36's closed payload (character and
        text); without, M1.4o's older form, kept so its logs' digests stand."""
        t = self.token("table-alex")
        said = draft("said", "relay", {"close": "alex"}, present("lienhart"),
                     {"player": "alex", "character": "lienhart", "text": text})
        n = self.seq + 1
        request = {"character": character, "text": text} if character else {"text": text}
        self.take([said], admission(t, "message", request, self.generation),
                  receipt(t, "wrote", self.generation, batches=[n]), token=t)
        return t

    def malformed(self, text="I say “I bar the door.", mark="“"):
        """A malformed message, refused in the request ledger alone: its admission and refused receipt, one commit, no batch
        (Part 8, section 5, *A malformed message is refused in the ledger alone*; Part 1, section 23; ruling #29)."""
        t = self.token("table-alex")
        self.take([], admission(t, "message", {"text": text}, self.generation),
                  receipt(t, "refused", self.generation, reply=MALFORMED(mark)), token=t)
        return t

    def session(self):
        t = self.token("steward")
        n = self.seq + 1
        self.sessions += 1
        self.take([world("session", {"session": self.sessions, "players": ["alex"]}, "patent")],
                  admission(t, "session", {"players": ["alex"]}, self.generation),
                  rec("receipt", tag="session", token=t, generation=self.generation, answer="wrote", batches=[n]), token=t)
        return n

    def glance(self):
        """A first glance: its call and waiting step, its admission and its wait."""
        t, n = self.token(), self.seq + 1
        self.find = canonical(["z1", "exam", n])
        self.cutoff = n + 1
        self.take([call("ask", LOOK, ["z1", "exam", n]), *waiting_step()], admission(t, "call", {"verb": "ask", "fields": LOOK}),
                  self.wait(t), token=t)
        return t

    def wait(self, token, **fields):
        return rec("wait opened", **{"token": token, "occasion": self.find, "step": self.cutoff, "deadline": clock(self.now + 90), **fields})

    def ask_again(self):
        """A fresh ask of the same examination, which writes nothing."""
        t = self.token()
        self.take([], admission(t, "call", {"verb": "ask", "fields": {**LOOK, "continues": self.cutoff}}), self.wait(t))
        return t

    def timed_out(self, token, batches=(), **fields):
        return [rec("wait settled", token=token, settled="waiting"),
                receipt(token, "waiting", **{"refers": [self.cutoff], **({"batches": list(batches)} if batches else {}), **fields})]

    def next(self, token=None):
        t = token or self.token()
        self.take(head(), admission(t, "next", NEXT_CALL), token=t)
        return t

    def search_ends(self, token):
        """A next reaches a search's end: its waiting step and its wait."""
        n = self.seq + 1
        self.find, self.cutoff = canonical(["z1", "exam", n]), n
        self.take(waiting_step(), self.wait(token), token=token)

    # The preparer
    def turn(self):
        n = self.seq + 1
        self.take([world("turn", {"year": 1495, "season": "winter", "ember_wednesday": "1495-12-16", "opening": False, "weather": n,
                                  "kin": "not built: kin-offstage", "gains": "not built: gains", "book": [], "horizon": "1495-12-30"})])
        self.passing, self.passed = canonical(["pass", n]), n
        return n

    def run(self, key, n=1, **fields):
        return {"key": key, "n": n, "generation": self.generation, "life": self.life, **fields}

    def started(self, run, kind="the pass", as_of=None, **fields):
        as_of = (self.passed if kind == "the pass" else self.cutoff) if as_of is None else as_of
        return rec("run started", run=run, occasion_kind=kind, as_of=as_of, deadline=clock(self.now + 300), **fields)

    def start(self, key, n=1, kind="the pass", **fields):
        r = self.run(key, n)
        self.take([], self.started(r, kind, **fields))
        return r

    def failed(self, run, failure="timed out"):
        return rec("run ended", run=run, outcome="failed", failure=failure)

    def notice(self, kind, tag, **concerns):
        return rec("notice raised", tag=tag, notice={"campaign": CAMPAIGN, "generation": self.generation, "kind": kind,
                                                     "cause": Ref(tag), "concerns": concerns})

    def empty(self):
        return [world("pass", {"turn": self.passed, "attempts": 2, "outcome": "committed empty: failed twice", "prepared": [], "picks": []})]

    def empty_records(self, run):
        n = self.seq + 1
        return [self.failed(run), rec("occasion closed", occasion=run["key"], occasion_kind="the pass", outcome="empty", batch=n),
                self.notice("committed-empty", "emptied", entry=n)]

    def submit(self, run, ordinal, items=()):
        t = submission_token(run, ordinal)
        return t, admission(t, "submission", {"from": {"run": run, "ordinal": ordinal}, "items": list(items)}, self.generation)

    def refuse(self, run, ordinal, *more):
        t, admitted = self.submit(run, ordinal)
        self.take([], admitted, receipt(t, "refused", self.generation, reply=REFUSALS), *more)

    def commit_pass(self, run, ordinal=1):
        n = self.seq + 1
        t, admitted = self.submit(run, ordinal)
        self.take([world("pass", {"turn": self.passed, "attempts": 1, "outcome": "committed", "prepared": [], "picks": []})],
                  admitted, receipt(t, "wrote", self.generation, batches=[n]), rec("run ended", run=run, outcome="committed", batch=n),
                  rec("occasion closed", occasion=run["key"], occasion_kind="the pass", outcome="committed", batch=n), token=t)

    def found(self, run, *more):
        """The finding: its submission's admission and receipt, its run's end, its occasion's close, and what it settles."""
        n = self.seq + 1
        t, admitted = self.submit(run, 1)
        record = {"search": self.cutoff - 1, "outcome": "nothing here", "found": "Paper, bought and paid for.", "cites": [], "things": []}
        inputs = {"as_of": self.cutoff, "packet": [], "rule": "The Campaign and Its Situations Zero §3", "rules": RELEASE}
        self.take([draft("prepared", "preparer", "sealed", NONE, {"what": "finding", "record": record, "inputs": inputs}),
                   ret("ask", "finding", {"of": ["Gerbott's book"], "outcome": "nothing", "found": "Paper, bought and paid for.", "took": "a quarter-hour"})],
                  admitted, receipt(t, "wrote", batches=[n]), rec("run ended", run=run, outcome="committed", batch=n),
                  rec("occasion closed", occasion=run["key"], occasion_kind="a finding", outcome="committed", batch=n), *more, token=t)
        return n

    def settles(self, token, batches=(), **fields):
        n = self.seq + 1
        return [rec("wait settled", token=token, settled="found", finding=n),
                receipt(token, "found", **{"refers": [n, n + 1], **({"batches": list(batches)} if batches else {}), **fields})]

    def exhausted(self):
        """A glance whose finding has failed twice, its deadline past."""
        t = self.glance()
        r1 = self.start(self.find, 1, "a finding")
        self.take([], *self.timed_out(t, [self.cutoff - 1]))
        self.take([], self.failed(r1))
        r2 = self.start(self.find, 2, "a finding")
        self.take([], self.failed(r2), self.notice("preparer-exhausted", "exhausted", key=self.find, n=2))

    def grant(self, tag="grant"):
        t = self.token("steward")
        self.take([], admission(t, "release", {"occasion": self.find}), rec("release granted", tag=tag, occasion=self.find, token=t),
                  receipt(t, "operational", records=[Ref(tag)], reply={"done": "granted"}))

    def use(self, run, grant="grant"):
        self.take([], self.started(run, "a finding", grant=Ref(grant)), rec("release used", occasion=run["key"], grant=Ref(grant), run=run))

    def acknowledge(self, raised):
        t = self.token("steward")
        if isinstance(raised, str):
            at = 0
            for commit, batch in enumerate(self.commits, 1):
                at += len(batch["entries"])
                for n, record in enumerate(batch["records"]):
                    if record.get("#") == raised:
                        cause = {"commit": commit, "at": at, "n": n}
                        break
                else:
                    continue
                break
            else:
                raise AssertionError(f"no raised notice tagged {raised}")
        else:
            cause = raised
        target = {"campaign": CAMPAIGN, "generation": self.generation, "cause": cause}
        self.take([], admission(t, "acknowledgement", {"notice": target}, self.generation),
                  rec("notice acknowledged", tag=t, raised=cause, token=t),
                  receipt(t, "operational", records=[Ref(t)], reply={"done": "acknowledged"}))

    def release(self, player, start, through, withheld=()):
        eid = lambda x: {"at": x[0], "n": x[1]}
        return rec("released", reader={"party": "table", "player": player}, stream="book", generation=self.generation,
                   **{"from": start if start == "start" else eid(start)}, through=eid(through), withheld=[eid(x) for x in withheld])

    # Damage
    def last(self, kind, at=-1, **match):
        return next(r for r in self.commits[at]["records"] if r["kind"] == kind and all(r.get(k) == v for k, v in match.items()))

    def drop(self, kind, at=-1, **match):
        gone = self.last(kind, at, **match)
        self.commits[at]["records"] = [r for r in self.commits[at]["records"] if r is not gone]
        return gone

    def later(self, kind, **match):
        """Moves a record of the last commit into a commit of its own."""
        self.take([], self.drop(kind, **match))

    def build(self):
        tags = {}
        seq = 0
        for number, c in enumerate(self.commits, 1):
            c["commit"] = c.get("number", number)
            c["first"], seq = seq + 1, seq + len(c["entries"])
            for n, r in enumerate(c["records"]):
                r["position"] = {"commit": c["commit"], "at": seq, "n": n}
                if "#" in r:
                    tags[r.pop("#")] = r["position"]

        def resolve(v):
            if isinstance(v, Ref):
                return tags[v]
            if isinstance(v, dict):
                return {k: resolve(x) for k, x in v.items()}
            return [resolve(x) for x in v] if isinstance(v, list) else v

        out, prev = [], sha(canonical({"campaign": CAMPAIGN, "generation": 1}))
        for i, c in enumerate(self.commits):
            entries = []
            for k, item in enumerate(c["entries"]):
                e = dict(item, seq=c["first"] + k + c.get("skip", 0), batch=c["first"] + c.get("skip", 0), prev=prev, written=clock(10 * i))
                if k == 0 and c["request"]:
                    e["request"] = c["request"]
                if "key" in e:
                    e["key"] = canonical(item["key"])
                entries.append(e)
                prev = sha(canonical(e))
            records = [resolve(r) for r in c["records"]]
            for r in records:
                if r["kind"] == "receipt":
                    r.setdefault("as_of", r["position"]["at"])
                r["position"] = {**r["position"], **r.pop("misplaced", {})}
            out.append({"commit": c["commit"], "entries": entries, "records": records})
        return out


# --- The cases ----------------------------------------------------------------------------------------------------------

CASES = []


def lawful(name, reordered=False):
    def add(f):
        log = Log()
        f(log)
        CASES.append({"name": name, "log": log, "rule": None, "reordered": reordered})
    return add


def unlawful(name, rule):
    def add(f):
        log = Log()
        f(log)
        CASES.append({"name": name, "log": log, "rule": rule, "reordered": False})
    return add


# A request's life (section 5)
@lawful("a message admitted and answered with its batch")
def _(l): l.message()


@lawful("a message's receipt ordered before its admission", reordered=True)
def _(l):
    l.message(); l.commits[-1]["records"].reverse()


@lawful("a malformed message refused in the ledger alone, its admission and refusal in one commit")
def _(l): l.malformed()


@lawful("a malformed message refused, then sent again corrected under a fresh token")
def _(l):
    l.malformed(); l.message()


@unlawful("a message admitted with neither its batch nor its refusal", "message-headless")
def _(l):
    l.malformed(); l.drop("receipt")


@unlawful("a message written, then refused in a later commit", "message-refused-apart")
def _(l):
    t = l.message(); l.drop("receipt")
    l.take([], receipt(t, "refused", l.generation, reply=MALFORMED()))


@unlawful("a malformed message refused in a commit holding a batch", "message-refused-batch")
def _(l):
    l.malformed(); l.commits[-1]["entries"] = [world("span", SPAN)]


@unlawful("a batch whose token was never admitted", "batch-unadmitted")
def _(l):
    t = l.message(); l.commits[-1]["records"] = []


@unlawful("a second batch for an answered message", "batch-answered")
def _(l):
    t = l.message(); l.take([world("span", SPAN)], token=t)


@unlawful("one token admitted twice", "admission-twice")
def _(l):
    l.message(); l.take([], l.last("admission"))


@unlawful("a message admitted in a generation the store never had", "admission-generation")
def _(l):
    l.message()
    for r in l.commits[-1]["records"]:
        r["generation"] = 2


@unlawful("an admission whose digest is another request's", "admission-digest")
def _(l):
    l.message(); l.last("admission")["digest"] = digest("message", {"text": "I leave the door."})


@unlawful("an admission digested as another operation", "admission-digest")
def _(l):
    l.message(); l.last("admission")["digest"] = digest("aside", {"text": "I bar the door."})


@unlawful("a message admitted on the narrator's credential", "record-schema")
def _(l):
    l.message(); l.last("admission")["sender"] = NARRATOR


@unlawful("a release admitted on the preparer's credential", "record-schema")
def _(l):
    l.exhausted(); l.grant(); l.last("admission")["sender"] = PREPARER


@unlawful("a receipt for a token never admitted", "receipt-unadmitted")
def _(l):
    l.message(); l.take([], receipt("narr-request-999999", "replayed", refers=[1]))


@unlawful("a message answered twice", "receipt-twice")
def _(l):
    l.message(); l.take([], l.last("receipt"))


@unlawful("a receipt naming another generation than its admission's", "receipt-generation")
def _(l):
    l.message(); l.last("receipt")["generation"] = 2


@unlawful("a receipt naming a batch another request wrote", "receipt-batches")
def _(l):
    l.message(); l.message("I light the lamp."); l.last("receipt")["batches"] = [1]


@unlawful("a receipt naming its own batch and another's", "receipt-batches")
def _(l):
    l.message(); l.message("I light the lamp."); l.last("receipt")["batches"] = [1, 2]


# The log's order and its records' places (sections 4 and 9)
@unlawful("two commits of one number", "commit-order")
def _(l):
    l.message(); l.message("I light the lamp."); l.commits[-1]["number"] = 2


@unlawful("an entry missing from the book", "book-gap")
def _(l):
    l.message(); l.message("I light the lamp."); l.commits[-1]["skip"] = 1; l.last("receipt")["batches"] = [3]
    for r in l.commits[-1]["records"]: r["misplaced"] = {"at": 3}


for field, value in (("commit", 9), ("at", 7), ("n", 4)):
    @unlawful(f"a record whose position gives another {field}", "record-position")
    def _(l):
        l.message(); l.last("receipt")["misplaced"] = {field: value}; l.last("receipt")["as_of"] = 1


@unlawful("a receipt with a field its kind doesn't have", "record-schema")
def _(l):
    l.message(); l.last("receipt")["paid"] = True


# A glance's wait (section 5; ruling #27, section 31)
@lawful("a glance waiting, as a kill before its settlement leaves it")
def _(l): l.glance()


@lawful("a glance answered waiting at its deadline, naming its own step")
def _(l):
    t = l.glance(); l.take([], *l.timed_out(t, [1]))


@lawful("a glance's receipt ordered before its settlement", reordered=True)
def _(l):
    t = l.glance(); l.take([], *reversed(l.timed_out(t, [1])))


@lawful("a fresh ask answered waiting, naming the step another request wrote")
def _(l):
    t = l.glance(); l.take([], *l.timed_out(t, [1])); u = l.ask_again(); l.take([], *l.timed_out(u))


@lawful("a glance answered found with its finding")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1]))


@lawful("a finding's records in the reverse order", reordered=True)
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1])); l.commits[-1]["records"].reverse()


@lawful("one finding settling two glances")
def _(l):
    t = l.glance(); u = l.ask_again(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1]), *l.settles(u))


@lawful("a finding after a waiting answer, which it leaves alone")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.take([], *l.timed_out(t, [1])); l.found(r)


@lawful("a fresh ask after the finding, replayed")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); n = l.found(r, *l.settles(t, [1])); u = l.token()
    l.take([], admission(u, "call", {"verb": "ask", "fields": {**LOOK, "continues": l.cutoff}}), receipt(u, "replayed", refers=[n + 1]))


@unlawful("a glance settled by its deadline with no receipt", "glance-unanswered")
def _(l):
    t = l.glance(); l.take([], l.timed_out(t)[0])


@unlawful("a glance settled by its deadline, its receipt in the next commit", "glance-unanswered")
def _(l):
    t = l.glance(); l.take([], *l.timed_out(t, [1])); l.later("receipt")


@unlawful("a glance settled by its finding with no receipt", "glance-unanswered")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, l.settles(t)[0])


@unlawful("a glance settled by its finding, its receipt in the next commit", "glance-unanswered")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1])); l.later("receipt", token=t)


@unlawful("a glance settled found and answered waiting", "glance-apart")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, l.settles(t)[0], l.timed_out(t, [1])[1])


@unlawful("a glance answered wrote with its wait open", "glance-apart")
def _(l):
    t = l.glance(); l.take([], receipt(t, "wrote", batches=[1]))


@unlawful("a glance answered waiting with no wait settled", "glance-apart")
def _(l):
    t = l.glance(); l.take([], l.timed_out(t, [1])[1])


@unlawful("a waiting receipt naming an entry that isn't its step", "glance-step")
def _(l):
    t = l.glance(); l.message(); l.take([], *l.timed_out(t, [1], refers=[3]))


@unlawful("a waiting receipt naming its step and another entry", "glance-step")
def _(l):
    t = l.glance(); l.message(); l.take([], *l.timed_out(t, [1], refers=[2, 3]))


@unlawful("a waiting receipt naming another wait's step", "glance-step")
def _(l):
    t = l.glance(); step = l.cutoff; l.take([], *l.timed_out(t, [1])); u = l.glance(); l.take([], *l.timed_out(u, [3], refers=[step]))


@unlawful("a waiting receipt naming no step", "record-schema")
def _(l):
    t = l.glance(); l.take([], *l.timed_out(t, [1])); l.last("receipt").pop("refers")


@unlawful("a found receipt naming the glance's own step", "glance-finding")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1], refers=[2]))


@unlawful("a found receipt naming its finding and the glance's own step", "glance-finding")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1], refers=[2, 3]))


@unlawful("a post answered waiting", "glance-other")
def _(l):
    t = l.token(); l.message(); l.take([], admission(t, "post", {"parts": []}), receipt(t, "waiting", refers=[1]))


@unlawful("a wait for a token never admitted", "wait-unadmitted")
def _(l):
    l.glance(); l.take([], l.wait("narr-request-999999"))


@unlawful("a second wait for one token", "wait-twice")
def _(l):
    t = l.glance(); l.take([], l.wait(t))


@unlawful("a wait settled again by its timer after its finding", "wait-settled")
def _(l):
    t = l.glance(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1])); l.take([], l.timed_out(t)[0])


@unlawful("a finding that leaves a second glance's wait open", "wait-left")
def _(l):
    t = l.glance(); l.ask_again(); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1]))


@unlawful("a wait settled found by an entry of an earlier commit", "wait-finding")
def _(l):
    t = l.next(); l.search_ends(t); l.take([], rec("wait settled", token=t, settled="found", finding=1))


# A next's stages (Part 4, section 4; rulings #42 and #45, section 31)
def answered(l, t, *batches):
    return receipt(t, "wrote", batches=list(batches))


@lawful("a next's head, its later stages still open")
def _(l): l.next()


@lawful("a next's head, a dawn and its end with its receipt")
def _(l):
    t = l.next(); l.take(dawn(), token=t); l.take(end(), answered(l, t, 1, 2, 3), token=t)


@lawful("a next's head, dawn and end across a reopening")
def _(l):
    t = l.next(); l.open(); l.take(dawn(), token=t); l.take(end(), answered(l, t, 1, 2, 3), token=t)


@lawful("a next refused, with its admission and receipt")
def _(l):
    t = l.token(); l.take([*head(), refusal()], admission(t, "next", NEXT_CALL), answered(l, t, 1), token=t)


@lawful("a next's wait settled by its deadline, then its end with its receipt")
def _(l):
    t = l.next(); l.search_ends(t); l.take([], l.timed_out(t)[0]); l.take(end(), answered(l, t, 1, 2, 3), token=t)


@lawful("a next's wait settled by its finding, then its end with its receipt")
def _(l):
    t = l.next(); l.search_ends(t); r = l.start(l.find, 1, "a finding"); l.found(r, l.settles(t)[0])
    l.take(end(), answered(l, t, 1, 2, 5), token=t)


@lawful("a next's wait settled, its end not yet written")
def _(l):
    t = l.next(); l.search_ends(t); l.take([], l.timed_out(t)[0])


@lawful("a next's wait kept across a reopening, then settled, and its end")
def _(l):
    t = l.next(); l.search_ends(t); l.open(); l.take([], l.timed_out(t)[0]); l.take(end(), answered(l, t, 1, 2, 3), token=t)


@unlawful("a next's end without its receipt", "next-no-receipt")
def _(l):
    t = l.next(); l.take(end(), token=t)


@unlawful("a next's end, its receipt in the next commit", "next-no-receipt")
def _(l):
    t = l.next(); l.take(end(), answered(l, t, 1, 2), token=t); l.later("receipt")


@unlawful("a next refused without its receipt", "next-no-receipt")
def _(l):
    t = l.token(); l.take([*head(), refusal()], admission(t, "next", NEXT_CALL), token=t)


@unlawful("a next answered with its accepted head", "next-answered-apart")
def _(l):
    t = l.next(); l.commits[-1]["records"].append(answered(l, t, 1))


@unlawful("a next answered with a dawn", "next-answered-apart")
def _(l):
    t = l.next(); l.take(dawn(), answered(l, t, 1, 2), token=t)


@unlawful("a next answered waiting, as a glance would be", "glance-other")
def _(l):
    t = l.next(); l.search_ends(t); l.take([], *l.timed_out(t, [1, 2]))


@unlawful("a next answered found, as a glance would be", "glance-other")
def _(l):
    t = l.next(); l.search_ends(t); r = l.start(l.find, 1, "a finding"); l.found(r, *l.settles(t, [1, 2]))


@unlawful("a next ended with its wait open", "next-wait-open")
def _(l):
    t = l.next(); l.search_ends(t); l.take(end(), answered(l, t, 1, 2, 3), token=t)


@unlawful("a next ended in the commit that settles its wait", "next-wait-open")
def _(l):
    t = l.next(); l.search_ends(t); l.take(end(), l.timed_out(t)[0], answered(l, t, 1, 2, 3), token=t)


@unlawful("a next refused after its head", "next-refused-late")
def _(l):
    t = l.next(); l.take([refusal()], answered(l, t, 1, 2), token=t)


@unlawful("a next refused after its head, a dawn and a reopening", "next-refused-late")
def _(l):
    t = l.next(); l.take(dawn(), token=t); l.open(); l.take([refusal()], answered(l, t, 1, 2, 3), token=t)


@unlawful("a next with a second accepted head", "next-second-head")
def _(l):
    t = l.next(); l.take(head(), token=t)


@unlawful("a next with two accepted heads in its first batch", "next-second-head")
def _(l):
    t = l.token(); l.take(head() * 2, admission(t, "next", NEXT_CALL), token=t)


@unlawful("a next with an accepted and a refused head in one batch", "next-second-head")
def _(l):
    t = l.token(); l.take([*head(), *head(), refusal()], admission(t, "next", NEXT_CALL), answered(l, t, 1), token=t)


@unlawful("a next admitted with nothing written", "next-headless")
def _(l):
    t = l.token(); l.take([], admission(t, "next", NEXT_CALL))


@unlawful("a next admitted alone, its head in the next commit", "next-headless")
def _(l):
    t = l.token(); l.take([], admission(t, "next", NEXT_CALL)); l.take(head(), token=t)


@unlawful("a next ended and answered with no head", "next-no-head")
def _(l):
    t = l.token(); l.take(end(), admission(t, "next", NEXT_CALL), answered(l, t, 1), token=t)


@unlawful("a next ended in its head's own batch", "next-no-head")
def _(l):
    t = l.token(); l.take([*head(), *end()], admission(t, "next", NEXT_CALL), answered(l, t, 1), token=t)


@unlawful("a next ending another next's head", "next-no-head")
def _(l):
    l.next(); t = l.token(); l.take(end(), admission(t, "next", NEXT_CALL), answered(l, t, 2), token=t)


@unlawful("a next ended twice", "batch-answered")
def _(l):
    t = l.next(); l.take(end(), answered(l, t, 1, 2), token=t); l.take(end(), token=t)


@unlawful("a post owning a next's head", "next-owner")
def _(l):
    t = l.token(); l.take(head(), admission(t, "post", {"parts": []}), token=t)


@unlawful("a post owning a next's end, answered", "next-owner")
def _(l):
    t = l.token(); l.take(end(), admission(t, "post", {"parts": []}), answered(l, t, 1), token=t)


@unlawful("a call owning a next's refusal, answered", "next-owner")
def _(l):
    t = l.token(); l.take([*head(), refusal()], admission(t, "call", {"verb": "next"}), answered(l, t, 1), token=t)


# The preparer's runs (section 7)
@lawful("the pass committed by its first run")
def _(l):
    l.turn(); r = l.start(l.passing); l.commit_pass(r)


@lawful("the pass failed once, then committed")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); l.commit_pass(l.start(l.passing, 2))


@lawful("the pass failed twice and committed empty")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2); l.take(l.empty(), *l.empty_records(r))


@lawful("the empty commit's records in the reverse order", reordered=True)
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2)
    l.take(l.empty(), *reversed(l.empty_records(r)))


@lawful("a run interrupted at an opening and run again under its number")
def _(l):
    l.turn(); r = l.start(l.passing); l.open([r]); l.commit_pass(l.start(l.passing))


@lawful("four submissions refused, and the fifth accepted")
def _(l):
    l.turn(); r = l.start(l.passing)
    for k in range(1, 5): l.refuse(r, k)
    l.commit_pass(r, 5)


@lawful("the fifth refusal with its run's failure")
def _(l):
    l.turn(); r = l.start(l.passing)
    for k in range(1, 5): l.refuse(r, k)
    l.refuse(r, 5, l.failed(r, "submissions refused"))


@unlawful("the fifth refusal without its run's failure", "fifth-refusal")
def _(l):
    l.turn(); r = l.start(l.passing)
    for k in range(1, 6): l.refuse(r, k)


@unlawful("the fifth refusal, its run's failure in the next commit", "fifth-refusal")
def _(l):
    l.turn(); r = l.start(l.passing)
    for k in range(1, 6): l.refuse(r, k)
    l.take([], l.failed(r, "submissions refused"))


@unlawful("a run numbered 2 before any failure", "run-number")
def _(l):
    l.turn(); l.start(l.passing, 2)


@unlawful("a run numbered 1 again after a failure", "run-number")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); l.open(); l.start(l.passing)


@unlawful("one run started twice", "run-running")
def _(l):
    l.turn(); l.start(l.passing); l.start(l.passing)


@unlawful("a run started in an earlier life", "run-life")
def _(l):
    l.turn(); l.open(); l.take([], l.started(l.run(l.passing, life=1)))


@unlawful("a rerun with another packet cutoff", "run-cutoff")
def _(l):
    l.turn(); r = l.start(l.passing); l.message(); l.open([r]); l.start(l.passing, as_of=2)


@unlawful("a run started for a pass already committed", "run-closed")
def _(l):
    l.turn(); r = l.start(l.passing); l.commit_pass(r); l.start(l.passing)


@unlawful("a run ended that was never started", "run-ended")
def _(l):
    l.turn(); l.take([], l.failed(l.run(l.passing)))


@unlawful("a run ended twice", "run-ended")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); l.take([], l.failed(r))


@unlawful("a run interrupted outside an opening", "run-interrupted")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], rec("run ended", run=r, outcome="interrupted"))


@unlawful("a submission for a run that has failed", "submission-run")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); l.refuse(r, 1)


@unlawful("a submission for a run another life left", "submission-run")
def _(l):
    l.turn(); r = l.start(l.passing); l.open([r]); l.refuse(r, 1)


for kind, match in (("admission", {}), ("receipt", {}), ("occasion closed", {})):
    @unlawful(f"a committed run whose commit has no {kind}", {"admission": "batch-unadmitted"}.get(kind, "run-committed"))
    def _(l):
        l.turn(); r = l.start(l.passing); l.commit_pass(r); l.drop(kind)


@unlawful("a pass committed with its run still running", "close-uncommitted")
def _(l):
    l.turn(); r = l.start(l.passing); l.commit_pass(r); l.drop("run ended")


for kind in ("occasion closed", "notice raised"):
    @unlawful(f"the pass's second failure without its {kind}", "second-failure")
    def _(l):
        l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2)
        l.take(l.empty(), *l.empty_records(r)); l.drop(kind)


@unlawful("the pass's second failure, its empty commit in the next", "second-failure")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2); l.take([], l.failed(r))
    l.take(l.empty(), *l.empty_records(r)[1:])


@unlawful("the pass closed empty with no failures", "close-unjustified")
def _(l):
    l.turn(); l.take(l.empty(), *l.empty_records(l.run(l.passing))[1:])


@unlawful("the pass closed empty after one failure", "close-unjustified")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); l.take(l.empty(), *l.empty_records(r)[1:])


@unlawful("the pass closed empty twice", "close-twice")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2); l.take(l.empty(), *l.empty_records(r))
    l.take([], rec("occasion closed", occasion=l.passing, occasion_kind="the pass", outcome="empty", batch=l.seq))


@unlawful("the failed pass also raising an exhausted finding's notice", "notice-kind")
def _(l):
    l.turn(); r = l.start(l.passing); l.take([], l.failed(r)); r = l.start(l.passing, 2)
    l.take(l.empty(), *l.empty_records(r), l.notice("preparer-exhausted", "wrong", key=l.passing, n=2))


# The steward's release of a finding (section 7)
@lawful("a finding failed twice, and exhausted")
def _(l): l.exhausted()


@lawful("an exhausted finding released, and its third run committed")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.found(r)


@lawful("an authorised run interrupted, and run again on the same release")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.open([r]); l.start(l.find, 3, "a finding", grant=Ref("grant"))


@lawful("a third failure, exhausted again, and a fresh release for the fourth")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r)
    l.take([], l.failed(r), l.notice("preparer-exhausted", "again", key=l.find, n=3)); l.grant("second"); l.use(l.run(l.find, 4), "second")


@unlawful("a finding's second failure without its notice", "exhausted-notice")
def _(l):
    l.exhausted(); l.drop("notice raised")


@unlawful("a finding's third failure with a notice of two", "exhausted-notice")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.take([], l.failed(r), l.notice("preparer-exhausted", "again", key=l.find, n=2))


@unlawful("a release granted after one failure", "grant-early")
def _(l):
    l.glance(); r = l.start(l.find, 1, "a finding"); l.take([], l.failed(r)); l.grant()


@unlawful("a release granted while the authorised run is running", "grant-early")
def _(l):
    l.exhausted(); l.grant(); l.use(l.run(l.find, 3)); l.grant("second")


@unlawful("a release granted while the authorised run waits to run again", "grant-early")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.open([r]); l.grant("second")


@unlawful("a second release granted while the first is unused", "grant-second")
def _(l):
    l.exhausted(); l.grant(); l.grant("second")


@unlawful("a release granted to a token never admitted", "grant-unadmitted")
def _(l):
    l.exhausted(); l.grant(); l.drop("admission")


@unlawful("a third run naming a grant that is no release", "grant-none")
def _(l):
    l.exhausted(); l.take([], l.started(l.run(l.find, 3), "a finding", grant=Ref("exhausted")))


@unlawful("a third run that doesn't use its release", "grant-unused")
def _(l):
    l.exhausted(); l.grant(); l.start(l.find, 3, "a finding", grant=Ref("grant"))


@unlawful("a fourth run on the third's release", "grant-unused")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r)
    l.take([], l.failed(r), l.notice("preparer-exhausted", "again", key=l.find, n=3)); l.start(l.find, 4, "a finding", grant=Ref("grant"))


@unlawful("a fourth run's rerun naming the third's release", "grant-changed")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r)
    l.take([], l.failed(r), l.notice("preparer-exhausted", "again", key=l.find, n=3)); l.grant("second")
    r = l.run(l.find, 4); l.use(r, "second"); l.open([r]); l.start(l.find, 4, "a finding", grant=Ref("grant"))


for name, rule, grant in (("with no run started", "use-apart", "grant"), ("that was never granted", "use-none", "exhausted")):
    @unlawful(f"a release used {name}", rule)
    def _(l):
        l.exhausted(); l.grant(); l.take([], rec("release used", occasion=l.find, grant=Ref(grant), run=l.run(l.find, 3)))


@unlawful("a release used twice", "use-twice")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.take([], rec("release used", occasion=l.find, grant=Ref("grant"), run=r))


@unlawful("a rerun using its release again", "grant-reused")
def _(l):
    l.exhausted(); l.grant(); r = l.run(l.find, 3); l.use(r); l.open([r]); l.use(l.run(l.find, 3))


@unlawful("a third run with no grant", "record-schema")
def _(l):
    l.exhausted(); l.start(l.find, 3, "a finding")


# What has been released to a reader (section 10)
def posts(l, n=3):
    for k in range(n):
        t = l.token(); s = l.seq + 1
        l.take([shown(f"A cart passes the yard, {k + 1}.", present("lienhart", "dorle"))], admission(t, "post", {"parts": [k + 1]}),
               receipt(t, "wrote", batches=[s]), token=t)


@lawful("a reader's intervals, one after another")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.take([], l.release("dorle", (1, 0), (3, 0), [(2, 0)]))


@lawful("two readers released in one commit")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0)), l.release("alex", "start", (3, 0)))


@lawful("two readers released in one commit, the other way about", reordered=True)
def _(l):
    posts(l); l.take([], l.release("alex", "start", (3, 0)), l.release("dorle", "start", (1, 0)))


@lawful("a reader's intervals carried across a restore")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.restore(2); l.open(); l.take([], l.release("dorle", (1, 0), (3, 0)))


@unlawful("a release leaving a gap after the last", "release-frontier")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.take([], l.release("dorle", (2, 0), (3, 0)))


@unlawful("a release starting again from the start after a restore", "release-frontier")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.restore(2); l.open(); l.take([], l.release("dorle", "start", (3, 0)))


@unlawful("a release that moves nothing", "release-still")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.take([], l.release("dorle", (1, 0), (1, 0)))


@unlawful("a withheld event already released", "release-withheld")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (1, 0))); l.take([], l.release("dorle", (1, 0), (2, 0), [(1, 0)]))


@unlawful("a withheld event past its interval", "release-withheld")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (2, 0), [(3, 0)]))


@unlawful("a release through a batch the book doesn't hold", "release-nothing")
def _(l):
    posts(l); l.take([], l.release("dorle", "start", (9, 0)))


@unlawful("a release withholding an entry that heads no batch", "release-nothing")
def _(l):
    l.glance(); posts(l, 1); l.take([], l.release("dorle", "start", (3, 0), [(2, 0)]))


# Notices (section 9; ruling #22, section 30)
@lawful("one notice acknowledged by two requests")
def _(l):
    l.exhausted(); l.acknowledge("exhausted"); l.acknowledge("exhausted")


@unlawful("an acknowledgement of a notice never raised", "notice-unraised")
def _(l):
    l.message(); l.acknowledge({"commit": 2, "at": 1, "n": 0})


# Openings, copies and restores (sections 9 and 10)
def tails(l):
    dropped = [{"report": "tail-77a1", "bytes": 3172}, {"report": "tail-9c02", "bytes": 512}]
    l.open(tails=dropped)
    for t in dropped:
        raised = l.notice("tail-dropped", t["report"])
        raised["notice"].pop("concerns"); raised["notice"].update(t)
        l.commits[-1]["records"].append(raised)


@lawful("a session opened, and its copy recorded")
def _(l):
    n = l.session(); l.take([], rec("copy", generation=1, copy="cd" * 32, session=n, holds=Ref("session")))


@lawful("a session opened over an open glance, its copy recorded, then a branch the copy never holds")
def _(l):
    """P8-L2's restore world (Part 8, sections 10 and 16): a glance asked and still waiting when the steward opens the
    session, so the copy holds its admission and open wait; after the copy, a finding run for its occasion started and
    a table's message admitted and written, which a restore of that copy loses. The copy names session entry 3,
    and that opening's receipt holds batch 3. The session payload still counts 1. The message carries section 36's
    payload, Lienhart as alex's character; like every log here, it holds no registration (Part 1, section 14, the
    book's), so alex's registration of Lienhart, which the session's players and the message presuppose, is assumed."""
    l.glance()
    entry = l.session()
    l.take([], rec("copy", generation=1, copy="cd" * 32, session=entry, holds=Ref("session")))
    l.start(l.find, 1, "a finding"); l.message(character="lienhart")


@lawful("a session's copy restored in a new generation")
def _(l):
    l.restore(2); l.open(); l.message()


@lawful("an opening recording two dropped tails, each with its notice")
def _(l):
    l.message(); tails(l)


@unlawful("an opening recording two dropped tails with one notice", "opening-notices")
def _(l):
    l.message(); tails(l); l.commits[-1]["records"].pop()


# Section 47 (ruling #97, M1.AN13): an opening's records are the opening, then one notice for each tail its `tails`
# lists, in that order, then its interrupted runs in the order their occasions each first had a run started (the
# position of the occasion's first *run started*, whatever its number or life). Every case here names the order the
# adopted text gives; the occasions' and tails' own identities sort against it, so no other order passes by chance.
# Cases named "§47:" are new rules the production fold doesn't enforce until M1.AN13b.
Z, A, X = "tail-zzzz", "tail-aaaa", "tail-xxxx"


def turns(l, k):
    """k passes, each its own occasion, keyed by its turn's entry: [(key, turn)], oldest first."""
    out = []
    for _ in range(k):
        n = l.turn(); out.append((l.passing, n))
    return out


def go(l, occasion, n=1):
    key, turn = occasion
    r = l.run(key, n)
    l.take([], l.started(r, as_of=turn))
    return r


def told(l, report, tag=None, kind="tail-dropped", size=10):
    raised = l.notice(kind, tag or f"{report}@{len(l.commits)}")
    if kind == "tail-dropped":
        raised["notice"].pop("concerns"); raised["notice"].update({"report": report, "bytes": size})
    else:
        raised["notice"]["concerns"] = {"entry": 0}
    return raised


def opening(l, reports=(), runs=(), notices=None, swap=None, sizes=None):
    """The opening commit. `notices` replaces the told tails; `swap` exchanges two of the commit's records; `sizes`
    gives the tails' byte counts (10 each by default)."""
    l.life += 1
    sizes = sizes or [10] * len(reports)
    o = rec("opening", generation=l.generation, life=l.life, release=RELEASE,
            **({"tails": [{"report": t, "bytes": b} for t, b in zip(reports, sizes)]} if reports else {}))
    rs = [o, *(told(l, t) for t in reports)] if notices is None else [o, *notices]
    rs += [rec("run ended", run=r, outcome="interrupted") for r in runs]
    if swap:
        i, j = swap; rs[i], rs[j] = rs[j], rs[i]
    l.take([], *rs)


def two_tails(l, swap=None):
    l.message(); opening(l, (Z, A), swap=swap)


def tail_and_run(l, swap=None):
    (x,) = turns(l, 1); r = go(l, x); opening(l, (Z,), (r,), swap=swap)


def two_runs_one_number(l, swap=None):
    x, y = turns(l, 2)
    ry = go(l, y); rx = go(l, x)               # y's turn is younger and its key sorts after x's, but it ran first
    opening(l, (), (ry, rx), swap=swap)


def run_two_first(l, swap=None):
    x, y = turns(l, 2)
    ry1 = go(l, y); l.take([], l.failed(ry1))  # y ran first, and failed
    rx = go(l, x); ry2 = go(l, y, 2)           # x's run 1 starts before y's run 2
    opening(l, (), (ry2, rx), swap=swap)


def earlier_life(l, swap=None):
    x, y, z = turns(l, 3)
    rz = go(l, z); opening(l, (), (rz,))       # z's first run was in life 1, interrupted by the next opening
    rx = go(l, x); ry = go(l, y); rz2 = go(l, z)   # in life 2, z runs again under its number, after x and y
    opening(l, (), (rz2, rx, ry), swap=swap)


for name, make, size in (
    ("two tails, told in their opening's order though the second's report sorts first", two_tails, 3),
    ("a tail, then an open run", tail_and_run, 3),
    ("two open runs of one number, ended in the order their occasions first ran", two_runs_one_number, 3),
    ("an open run 2 whose occasion first ran before the other's open run 1", run_two_first, 3),
    ("three open runs, one occasion's first run in an earlier life, which keeps its place", earlier_life, 4),
):
    lawful(f"§47: an opening's records in order: {name}")(make)
    for i in range(size):
        for j in range(i + 1, size):
            unlawful(f"§47: an opening's records out of order: {name}, records {i} and {j} exchanged",
                     "opening-order")(lambda l, make=make, s=(i, j): make(l, s))


# Sol's M1.AN13-r0-F1: the notices are exactly the listed tails', each told once and no notice of another kind.
# Every record's position and every notice's cause is its own.
for name, reports, notices in (
    ("an unlisted tail's notice before the listed ones", (Z, A), lambda l: [told(l, X), told(l, Z), told(l, A)]),
    ("an unlisted tail's notice after the listed ones", (Z, A), lambda l: [told(l, Z), told(l, A), told(l, X)]),
    ("the first tail's notice missing", (Z, A), lambda l: [told(l, A)]),
    ("the last tail's notice missing", (Z, A), lambda l: [told(l, Z)]),
    ("every notice missing", (Z, A), lambda l: []),
    ("an unlisted tail's notice in a listed one's place", (Z, A), lambda l: [told(l, X), told(l, A)]),
    ("a tail's notice where no tail is listed", (), lambda l: [told(l, X)]),
    ("one tail told twice", (Z,), lambda l: [told(l, Z, "twice-1"), told(l, Z, "twice-2")]),
    ("a notice of another kind where no tail is listed", (), lambda l: [told(l, None, "copy@open", "copy-failed")]),
    ("a notice of another kind before a tail's", (Z,), lambda l: [told(l, None, "copy@open", "copy-failed"), told(l, Z)]),
):
    def make(l, reports=reports, notices=notices):
        l.message(); opening(l, reports, notices=notices(l))
    unlawful(f"§47: an opening's notices not its tails': {name}", "opening-notices")(make)


# Sol's M1.AN13o-r0-F1: a report names one tear (sections 4 and 9, step 1), so an opening lists each once. Two tails
# of one report with different byte counts are distinct objects to the schema's `uniqueItems`, and each matches its
# own notice; the checker's fold doesn't refuse it (checker: false), and the engine does, by the rule's own name.
@unlawful("an opening listing one tail report twice, with different byte counts, each with its notice", "tail-twice")
def _(l):
    l.message(); opening(l, (Z, Z), notices=[told(l, Z, "first"), told(l, Z, "again", size=11)], sizes=[10, 11])


@unlawful("an opening's tail notice whose cause is its interrupted run's position", "notice-cause")
def _(l):
    (x,) = turns(l, 1); r = go(l, x)
    opening(l, (Z,), (r,))
    rs = l.commits[-1]["records"]
    rs[2]["#"] = "cut"; rs[1]["notice"]["cause"] = Ref("cut")


@unlawful("an opening leaving an earlier life's run running", "opening-runs")
def _(l):
    l.turn(); l.start(l.passing); l.open()


@lawful("a generation that skips one an interrupted restore reserved")
def _(l):
    l.message(); l.restore(3); l.open()


@unlawful("a generation lower than the store's", "generation-order")
def _(l):
    l.restore(3); l.open(); l.restore(2)


@unlawful("a generation installed twice", "generation-order")
def _(l):
    l.restore(2); l.open(); l.restore(2)


@unlawful("an opening in the generation before the restore", "opening-generation")
def _(l):
    l.message(); l.restore(2); l.open(generation=1)


@unlawful("an opening that begins no new life", "opening-life")
def _(l):
    l.message(); l.open(life=1)


@unlawful("an opening committed with a message", "opening-alone")
def _(l):
    l.message(); m = l.commits.pop(); l.open(); l.commits[-1].update(entries=m["entries"], request=m["request"])
    l.commits[-1]["records"] += m["records"]


@unlawful("a run failed, not interrupted, by an opening", "opening-alone")
def _(l):
    l.turn(); r = l.start(l.passing); l.open(); l.commits[-1]["records"].append(l.failed(r))


@unlawful("a copy recorded in another generation", "copy-generation")
def _(l):
    n = l.session(); l.take([], rec("copy", generation=2, copy="cd" * 32, session=n, holds=Ref("session")))


@unlawful("a copy after an open glance naming the session number instead of its entry", "copy-position")
def _(l):
    l.glance()
    entry = l.session()
    assert entry == 3 and l.sessions == 1
    l.take([], rec("copy", generation=1, copy="cd" * 32, session=l.sessions, holds=Ref("session")))


@unlawful("a copy holding a position that the session receipt does not have", "copy-source")
def _(l):
    l.glance()
    entry = l.session()
    l.take([], rec("copy", generation=1, copy="cd" * 32, session=entry, holds={"commit": 3, "at": 2, "n": 1}))


@unlawful("a copy holding a session from the generation before the restore", "copy-source")
def _(l):
    l.restore(2)
    l.open()
    l.take([], rec("copy", generation=2, copy="cd" * 32, session=1, holds=Ref("session")))


@unlawful("a copy holding a session receipt committed apart from its entry", "copy-session-batch")
def _(l):
    entry = l.session()
    l.later("receipt")
    l.take([], rec("copy", generation=1, copy="cd" * 32, session=entry, holds=Ref("session")))


@unlawful("a copy holding a session batch with a second entry", "copy-session-batch")
def _(l):
    entry = l.session()
    l.commits[-1]["entries"].append(world("span", SPAN))
    l.take([], rec("copy", generation=1, copy="cd" * 32, session=entry, holds=Ref("session")))


@unlawful("a copy committed with its own session's receipt", "copy-order")
def _(l):
    entry = l.session()
    l.commits[-1]["records"].append(rec("copy", generation=1, copy="cd" * 32, session=entry, holds=Ref("session")))


@unlawful("a message of the generation before the restore", "admission-generation")
def _(l):
    l.restore(2); l.open(); l.generation = 1; l.message()


@unlawful("a submission for a run the restore's copy left running", "submission-generation")
def _(l):
    l.turn(); r = l.start(l.passing); l.restore(2); l.refuse(r, 1)


# --- The checker's fold, on the same histories --------------------------------------------------------------------------

def checker_fold(repo, revision):
    """check_spec.py's own fold (Part 8, section 9, step 2), taken from the pinned revision and run as it is."""
    source = subprocess.check_output(["git", "-C", repo, "show", f"{revision}:design/zero-spec/check_spec.py"], encoding="utf-8")
    body = re.search(r"^        def eid\(x\).*?^            return out\n", source, re.S | re.M)
    assert body, "the checker's fold has moved"
    return body.group(0)


def abstract(commits):
    """The checker names a `next`'s stages by an entry's kind; here they are the call, its refusal, and the block that ends it."""
    out = []
    for c in commits:
        entries = []
        for i, e in enumerate(c["entries"]):
            p, after = e["payload"], c["entries"][i + 1]["payload"] if i + 1 < len(c["entries"]) else {}
            stage = (p.get("verb"), p.get("part"))
            kind = e["kind"]
            if e["kind"] == "call" and p["verb"] == "next" and after.get("part") != "refused": kind = "next head"
            if stage == ("next", "refused"): kind = "next refused"
            if stage == ("next", "block"): kind = "next end"
            entry = {"seq": e["seq"], "kind": kind, **({"request": e["request"]} if "request" in e else {})}
            if kind == "world":
                entry["payload"] = p
            entries.append(entry)
        out.append({"commit": c["commit"], "entries": entries, "records": c["records"]})
    return out


def main(repo):
    revision = subprocess.check_output(["git", "-C", repo, "rev-parse", f"{REVISION}^{{commit}}"], encoding="utf-8").strip()
    check = validator_at(repo, revision)

    class Records:
        @staticmethod
        def iter_errors(r):
            try:
                check("crash:record", r)
            except AssertionError as e:
                yield e

    scope = {"json": json, "RV": Records}
    exec(textwrap.dedent(checker_fold(repo, revision)), scope)
    fold = scope["fold"]
    by_text = {text: i for i, (text, _) in RULES.items()}
    cases, names, problems = [], set(), []
    for case in CASES:
        commits, name, rule = case["log"].build(), case["name"], case["rule"]
        assert name not in names, name
        names.add(name)
        for c in commits:
            for e in c["entries"]:
                check("book:entry", e)
        view = abstract(commits)
        refused = next((k for k in range(1, len(view) + 1) if fold(view[:k])), None)
        out = {"name": name, "commits": commits}
        if rule is None:
            if not case["reordered"]:
                if refused: problems.append((name, fold(view)))
        elif rule in BEYOND:
            if refused: problems.append((name, rule, fold(view)))
            out["refused"] = {"commit": len(commits), "rule": rule, "also": []}
        else:
            if not refused:
                problems.append((name, rule, "the checker took it"))
                continue
            diagnostics = {x.split(":")[0] for x in fold(view[:refused])}
            if rule == "notice-unraised" and RULES[rule][0] in diagnostics:
                # The request and record name the same absent notice. The current
                # checker also reports the failed lookup through the request.
                diagnostics.discard("a notice acknowledged that its request doesn't name")
            found = {by_text[d] for d in diagnostics}
            if rule not in found: problems.append((name, rule, found))
            out["refused"] = {"commit": refused, "rule": rule, "also": sorted(found - {rule})}
        cases.append(out)
    assert not problems, "\n".join(map(str, problems))
    used = {c["refused"]["rule"] for c in cases if "refused" in c}
    also = {a for c in cases if "refused" in c for a in c["refused"]["also"]}
    print("rules no log is for:", sorted(RULES.keys() - used), "; of them named beside another:", sorted((RULES.keys() - used) & also))
    rules = {i: {"rule": text, "part": where, "checker": i not in BEYOND} for i, (text, where) in RULES.items() if i in used | also}
    lines = []
    for c in cases:
        commits = ",\n    ".join(canonical(x) for x in c["commits"])
        tail = f',\n   "refused": {canonical(c["refused"])}' if "refused" in c else ""
        lines.append(f'  {{"name": {json.dumps(c["name"], ensure_ascii=False)}, "commits": [\n    {commits}]{tail}}}')
    text = (f'{{"source": {{"repository": "alexjmarshall/atra-rpg", "commit": "{revision}"}},\n "campaign": "{CAMPAIGN}",\n "rules": {{\n  '
            + ",\n  ".join(f"{json.dumps(i)}: {json.dumps(r, ensure_ascii=False)}" for i, r in rules.items())
            + '},\n "cases": [\n' + ",\n".join(lines) + "\n]}\n")
    json.loads(text)
    (Path(__file__).parent / "ledger.json").write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(cases)} logs, {sum('refused' in c for c in cases)} unlawful, for {len(used)} rules")


if __name__ == "__main__":
    main(sys.argv[1])
