"""Collect the read-only evidence shared by the three CLO3D dataset reports."""

from __future__ import annotations

import argparse
import json
import re
import statistics
import subprocess
import tempfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUN_ROOT = ROOT / "artifacts" / "clo3d-tshirt-dataset-run"
UTC = timezone.utc
SHANGHAI = timezone(timedelta(hours=8))
TOKEN_FIELDS = ("input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens", "total_tokens")
OUTCOME_LABELS = {
    "verified_pass": "已通过",
    "quarantined": "隔离",
    "failed_quota_400": "配额 / HTTP 400",
    "failed_connection": "连接失败",
    "failed_interrupted": "中断",
    "failed": "其他失败",
    "running": "队列标记运行中",
    "unknown": "结果未验证",
}
ERROR_OUTCOMES = {
    "codex_100_http_400": "failed_quota_400",
    "codex_200_usage_limit": "failed_quota_400",
    "chatgpt_100codex_http_400": "failed_quota_400",
    "codex_100_connection_error": "failed_connection",
    "codex_100_interrupted": "failed_interrupted",
}
# Verified OpenAI API pricing for gpt-6.2-sol (per 1M tokens) and mypriors.com/subsidies
# plan fees & API-value multipliers (fetched 2026-12-07).
API_PRICING_GPT_6_2_SOL = {
    "model": "gpt-6.2-sol",
    "long_context_threshold": 272_000,
    "short": {"uncached_input": 2.00, "cached_input": 0.10, "output": 10.00},
    "long": {"uncached_input": 4.00, "cached_input": 0.20, "output": 15.00},
    "source_api": "https://developers.openai.com/api/docs/pricing",
    "source_subsidies": "https://mypriors.com/subsidies",
    "source_model": "https://mypriors.com/models/gpt-6.2-sol",
}
MYPRIORS_OPENAI_PLANS = (
    {"id": "plus_20", "plan": "ChatGPT Plus", "fee_usd": 20.0, "multiple": 9.711566475672525},
    {"id": "pro_100", "plan": "ChatGPT Pro 10x", "fee_usd": 100.0, "multiple": 19.42388749684362},
    {"id": "pro_200", "plan": "ChatGPT Pro 20x", "fee_usd": 200.0, "multiple": 19.42388749684362},
    {"id": "pro_500", "plan": "ChatGPT Pro 500", "fee_usd": 500.0, "multiple": 19.42388749684362},
)
# Observed active Codex subscription profiles in this workspace: 1x Pro 20x ($200) + 2x Pro 10x ($100).
WORKSPACE_SUBSCRIPTIONS = {
    "codex_seats": [
        {"label": "Codex 200 (ChatGPT Pro 20x)", "fee_usd": 200.0, "multiple": 19.42388749684362},
        {"label": "Codex 100 (ChatGPT Pro 10x)", "fee_usd": 100.0, "multiple": 19.42388749684362},
        {"label": "ChatGPT - 100Codex (ChatGPT Pro 10x)", "fee_usd": 100.0, "multiple": 19.42388749684362},
    ],
    "boat_plan_usd": 20.0,
}
R1_SOURCE = "t3-thread://v2/15864cd2-1b68-4508-8b36-199ade658999/9cc93585-8c8b-4ec0-aca3-f73ecdbd7554"
WORKER_CUTOFF = datetime(2026, 12, 4, 11, 8, tzinfo=UTC)
# R1 provisioning commands 44/104/144 and stop commands 429/434/440/444/446/455.
# These are approximate request times in UTC. The pool file contains ten boot
# readbacks and all slots, but the archived Boat usage no longer has charge records.
R1_LAUNCH = ((10, "11:13:14"), (20, "11:49:04"), (30, "11:54:06"))
R1_STOP = (
    ({1, 2, 3, 5, 6, 10, 11, 12, 13, 14, 22, 23, 24, 26, 30}, "12:56:46"),
    ({4, 8, 25, 28, 29}, "12:57:21"),
    ({7, 9, 15, 17, 18, 20}, "12:58:05"),
    ({19, 21}, "12:58:28"),
    ({27}, "13:00:20"),
    ({16}, "13:03:30"),
)
# These two completed T3 runs have no matching file in the canonical token log.
# Use their T3 timestamps for duration coverage. Leave their tokens unmeasured.
T3_TIMING = {
    ("FUZ2919I1MJY", "bx_mcc964vn"): ("2026-12-06T07:15:18.131Z", "2026-12-06T07:52:26.757Z"),
    ("YHZ1502D6ZYW", "bx_m874a4fz"): ("2026-12-04T11:19:52.763Z", "2026-12-04T11:48:05.316Z"),
}
WORKER = re.compile(
    r"(?:Build, seam, drape, verify, and design-match garment SPU|build, drape, verify, and export garment)\s+`([A-Z0-9_-]+)`"
)
SANDBOX = re.compile(r"\bbx_[a-z0-9]+\b")


def classify_outcome(row: dict) -> str:
    err = row.get("error") or ""
    if err in ERROR_OUTCOMES:
        return ERROR_OUTCOMES[err]
    low = err.lower()
    if "400" in low or "usage_limit" in low or "cooldown" in low:
        return "failed_quota_400"
    if "connection" in low:
        return "failed_connection"
    if "interrupted" in low:
        return "failed_interrupted"
    return row["status"]


def compute_api_cost(raw: dict, responses: dict) -> dict:
    p = API_PRICING_GPT_6_2_SOL
    s_rate, l_rate, thresh = p["short"], p["long"], p["long_context_threshold"]
    unc_total = raw["input_tokens"] - raw["cached_input_tokens"]
    flat_unc = unc_total * s_rate["uncached_input"] / 1_000_000
    flat_cac = raw["cached_input_tokens"] * s_rate["cached_input"] / 1_000_000
    flat_out = raw["output_tokens"] * s_rate["output"] / 1_000_000
    flat_total = flat_unc + flat_cac + flat_out
    if not responses:
        return {
            "flat_usd": flat_total,
            "tiered_usd": flat_total,
            "uncached_usd": flat_unc,
            "cached_usd": flat_cac,
            "output_usd": flat_out,
            "requests": 0,
            "long_context_requests": 0,
        }
    c_unc = c_cac = c_out = 0.0
    long_reqs = 0
    for u in responses.values():
        inp = u.get("input_tokens", 0)
        cin = u.get("cached_input_tokens", 0)
        unc = inp - cin
        out = u.get("output_tokens", 0)
        rate = l_rate if inp > thresh else s_rate
        if inp > thresh:
            long_reqs += 1
        c_unc += unc * rate["uncached_input"] / 1_000_000
        c_cac += cin * rate["cached_input"] / 1_000_000
        c_out += out * rate["output"] / 1_000_000
    return {
        "flat_usd": flat_total,
        "tiered_usd": c_unc + c_cac + c_out,
        "uncached_usd": c_unc,
        "cached_usd": c_cac,
        "output_usd": c_out,
        "requests": len(responses),
        "long_context_requests": long_reqs,
    }


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def local_time(value: str, fmt: str = "%m/%d %H:%M") -> str:
    return parse_time(value).astimezone(SHANGHAI).strftime(fmt)


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_report(path: Path, contents: str) -> None:
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=path.parent, prefix=f".{path.stem}-", delete=False
    ) as stream:
        temp = Path(stream.name)
        try:
            stream.write(contents.strip() + "\n")
            stream.close()
            temp.chmod(path.stat().st_mode & 0o777 if path.exists() else 0o644)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def vm_pools(run_root: Path) -> dict[int, list]:
    pools = defaultdict(dict)
    for path in sorted(run_root.glob("vm_pool*.json")):
        file_round = re.search(r"(?:^|_)r(\d+)(?:_|$)", path.stem)
        for row in load_json(path):
            name_round = re.search(r"(?:^|-)r(\d+)(?:-|$)", row.get("name", ""))
            match = file_round or name_round
            pools[int(match[1]) if match else 1][row["sandbox_id"]] = row
    return {round_no: list(rows.values()) for round_no, rows in pools.items()}


def boat_call(args: list[str]) -> dict:
    try:
        proc = subprocess.run(["boat", "--no-update", *args], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return {}
    try:
        value = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return {}
    if not isinstance(value, dict):
        return {}
    return value if proc.returncode == 0 or value.get("status") == 404 else {}


def read_boat(pools: dict[int, list]) -> dict:
    ids = sorted({x["sandbox_id"] for rows in pools.values() for x in rows})
    commands = {"billing": ["billing"], "wallet": ["wallet"], "limits": ["limits", "--all"], "list": ["--json", "list"]}
    commands.update({sid: ["--json", "usage", sid] for sid in ids})
    with ThreadPoolExecutor(max_workers=7) as pool:
        payloads = dict(zip(commands, pool.map(boat_call, commands.values())))
    return payloads


def read_session(path: Path, since: datetime, as_of: datetime, sandbox_rounds: dict[str, int]):
    if path.is_symlink() or path.stat().st_mtime < since.timestamp():
        return None
    with path.open("rb") as source:
        try:
            first = json.loads(next(source))
        except (StopIteration, ValueError):
            return None
        meta = first.get("payload", {})
        if first.get("type") != "session_meta" or not meta.get("timestamp"):
            return None
        started = parse_time(meta["timestamp"])
        if not since <= started <= as_of:
            return None
        key = None
        responses = {}
        totals = None
        model = None
        intervals = {}
        last_token_at = {}
        for line in source:
            if key is None and b'"role":"user"' not in line and b'"task_started"' not in line and b'"turn_context"' not in line:
                continue
            if key is not None and not any(marker in line for marker in (
                b'"task_started"', b'"task_complete"', b'"turn_aborted"', b'"token_usage_record"', b'"token_count"', b'"turn_context"'
            )):
                continue
            try:
                record = json.loads(line)
            except ValueError:
                continue  # A running session can have an incomplete append at the snapshot boundary.
            stamp = parse_time(record["timestamp"])
            if stamp > as_of:
                break
            data = record.get("payload", {})
            kind = data.get("type")
            if record["type"] == "response_item" and data.get("role") == "user" and key is None:
                prompt = "\n".join(part.get("text", "") for part in data.get("content", []))
                match = WORKER.search(prompt)
                if not match:
                    if prompt.startswith("# AGENTS.md instructions"):
                        continue
                    return None
                match_vm = SANDBOX.search(prompt)
                if not match_vm or match_vm[0] not in sandbox_rounds or (
                    "clo3d-tshirt-dataset-run/garments/" not in prompt and "WORKER_PLAYBOOK.md" not in prompt
                ):
                    return None
                key = (match[1], match_vm[0])
            elif record["type"] == "turn_context" and data.get("model"):
                model = data["model"]
            elif kind == "task_started":
                intervals[data["turn_id"]] = [stamp, None]
            elif kind in ("task_complete", "turn_aborted"):
                turn = intervals.get(data.get("turn_id"))
                if turn:
                    turn[1] = stamp
            elif record["type"] == "token_usage_record" and data.get("response_id"):
                responses[data["response_id"]] = data["usage"]
                last_token_at[data.get("turn_id")] = stamp
            elif kind == "token_count" and data.get("info"):
                totals = data["info"]["total_token_usage"]

    if key is None:
        return None
    by_response = {field: sum(row.get(field, 0) for row in responses.values()) for field in TOKEN_FIELDS}
    raw = {field: (totals or by_response).get(field, 0) for field in TOKEN_FIELDS}
    if raw["input_tokens"] + raw["output_tokens"] != raw["total_tokens"]:
        raise ValueError(f"Token fields do not reconcile in {path.name}")
    if not 0 <= raw["cached_input_tokens"] <= raw["input_tokens"] or not 0 <= raw["reasoning_output_tokens"] <= raw["output_tokens"]:
        raise ValueError(f"Token subsets exceed their totals in {path.name}")
    timing = [(a, b or max(a, last_token_at.get(turn, a))) for turn, (a, b) in intervals.items()]
    return {
        "id": meta["id"],
        "key": key,
        "model": model or "unknown",
        "usage": raw,
        "api_cost": compute_api_cost(raw, responses),
        "crosscheck": bool(responses) and totals is not None and raw == by_response,
        "intervals": timing,
        "open_turn": any(b is None for _, b in intervals.values()),
        "started": started,
    }


def union_seconds(intervals: list) -> float:
    seconds = 0.0
    end = None
    for start, stop in sorted(intervals):
        seconds += max(0, (stop - (max(start, end) if end else start)).total_seconds())
        end = max(end, stop) if end else stop
    return seconds


def usage_summary(sessions: list) -> dict:
    values = {k: sum(s["usage"][k] for s in sessions) for k in TOKEN_FIELDS}
    values["uncached_input_tokens"] = values["input_tokens"] - values["cached_input_tokens"]
    values["cache_rate"] = values["cached_input_tokens"] / values["input_tokens"] if values["input_tokens"] else None
    values["sessions"] = len(sessions)
    values["crosschecked"] = sum(s["crosscheck"] for s in sessions)
    values["api_flat_usd"] = sum(s["api_cost"]["flat_usd"] for s in sessions)
    values["api_tiered_usd"] = sum(s["api_cost"]["tiered_usd"] for s in sessions)
    values["api_uncached_usd"] = sum(s["api_cost"]["uncached_usd"] for s in sessions)
    values["api_cached_usd"] = sum(s["api_cost"]["cached_usd"] for s in sessions)
    values["api_output_usd"] = sum(s["api_cost"]["output_usd"] for s in sessions)
    values["requests"] = sum(s["api_cost"]["requests"] for s in sessions)
    values["long_context_requests"] = sum(s["api_cost"]["long_context_requests"] for s in sessions)
    return values


def sample_summary(values: list) -> dict:
    if not values:
        return {"count": 0}
    p25, _, p75 = statistics.quantiles(values, n=4, method="inclusive") if len(values) > 1 else values * 3
    return {
        "count": len(values), "mean": statistics.mean(values), "median": statistics.median(values),
        "p25": p25, "p75": p75, "min": min(values), "max": max(values),
    }


def r1_estimate(rows: list, base_hour_dollars: float | None) -> dict:
    if {row["slot"] for row in rows} != set(range(1, 31)):
        return {}
    boots = [json.loads(row["clo_boot_log"])["startedAt"] for row in rows if row.get("clo_boot_log")]
    if not boots:
        return {}
    day = min(boots)[:10]
    hours = 0.0
    for row in rows:
        slot = row["slot"]
        launch = next(when for last, when in R1_LAUNCH if slot <= last)
        stop = next(when for slots, when in R1_STOP if slot in slots)
        hours += (parse_time(f"{day}T{stop}Z") - parse_time(f"{day}T{launch}Z")).total_seconds() / 3600
    return {
        "vm_hours": hours,
        "dollars": hours * 2 * base_hour_dollars if base_hour_dollars is not None else None,
        "boot_readbacks": len(boots),
        "boot_first": min(boots),
        "boot_last": max(boots),
    }


def collect_snapshot(run_root: Path = RUN_ROOT, sessions_root: Path | None = None) -> dict:
    pools = vm_pools(run_root)
    sandbox_rounds = {}
    for round_no, rows in pools.items():
        for row in rows:
            sandbox_rounds.setdefault(row["sandbox_id"], round_no)

    boat = read_boat(pools)
    state = load_json(run_root / "batch_state.json")
    as_of = datetime.now(UTC)
    since = WORKER_CUTOFF
    manifests = sorted(run_root.glob("quarantine*/QUARANTINE_MANIFEST.json"))
    quarantined = {
        (row["spu"], row["source_thread_uri"].rsplit("/", 1)[-1]): row
        for path in manifests for row in load_json(path)["items"]
    }
    attempts = {}
    for row in state["items"]:
        sid = row.get("sandbox_id")
        if sid:
            attempts[(row["spu"], sid)] = classify_outcome(row)
        for history in row.get("quarantine_history", []):
            attempts[(row["spu"], history["previous_sandbox_id"])] = "quarantined"

    sessions = {}
    root = (sessions_root or Path.home() / ".codex" / "sessions").resolve()
    for path in sorted(root.rglob("*.jsonl")):
        session = read_session(path, since, as_of, sandbox_rounds)
        if session:
            previous = sessions.get(session["id"])
            if previous is None or session["usage"]["total_tokens"] > previous["usage"]["total_tokens"]:
                sessions[session["id"]] = session
    rows = list(sessions.values())
    rows_by_round = defaultdict(list)
    for session in rows:
        key = session["key"]
        session["round"] = sandbox_rounds[key[1]]
        session["outcome"] = attempts.get(key, "unknown")
        rows_by_round[session["round"]].append(session)
    matched_keys = {row["key"] for row in rows}
    missing = [list(key) for key in attempts if key not in matched_keys]
    timing = defaultdict(list)
    for row in rows:
        timing[row["key"]].extend(row["intervals"])
    for key, (start, end) in T3_TIMING.items():
        if key in attempts and not timing[key]:
            timing[key].append((parse_time(start), parse_time(end)))

    all_intervals = [pair for intervals in timing.values() for pair in intervals]
    wallet = boat["wallet"].get("balanceDollars")
    base_hour_price = boat["limits"].get("overagePrices", {}).get("vmHourDollars")
    billing_limits = boat["billing"].get("limits", {})
    rounds = []
    for round_no, pool in sorted(pools.items()):
        pool_ids = {row["sandbox_id"] for row in pool if sandbox_rounds[row["sandbox_id"]] == round_no}
        usages = [boat[sid] for sid in sorted(pool_ids)]
        billed = [u for u in usages if "dollars" in u and "seconds" in u and u.get("billingMultiplier")]
        exact_dollars = sum((Decimal(str(u["dollars"])) for u in billed), Decimal(0))
        round_intervals = [pair for (_, sid), intervals in timing.items() if sid in pool_ids for pair in intervals]
        outcome_counts = Counter(outcome for (_, sid), outcome in attempts.items() if sid in pool_ids)
        exact = len(billed) == len(pool_ids) and bool(pool_ids)
        estimate = r1_estimate(pool, base_hour_price) if round_no == 1 and not billed else {}
        token_outcomes = set(outcome_counts) | {s["outcome"] for s in rows_by_round[round_no]}
        rounds.append({
            "round": round_no,
            "vm_count": len(pool_ids),
            "api_count": len(billed),
            "missing_404": sum(u.get("status") == 404 for u in usages),
            "running_vms": sum(bool(u.get("running")) for u in billed),
            "live_vm_states": dict(Counter(
                x.get("state", "unknown") for x in boat["list"].get("sandboxes", []) if x.get("id") in pool_ids
            )),
            "dollars": float(exact_dollars) if billed else None,
            "vm_hours": sum(u["seconds"] / u["billingMultiplier"] for u in billed) / 3600 if billed else None,
            "billing_exact": exact,
            "estimate": estimate,
            "start": min(x[0] for x in round_intervals).isoformat() if round_intervals else None,
            "end": max(x[1] for x in round_intervals).isoformat() if round_intervals else None,
            "active_hours": union_seconds(round_intervals) / 3600,
            "outcomes": dict(outcome_counts),
            "tokens": usage_summary(rows_by_round[round_no]),
            "tokens_by_outcome": {
                label: usage_summary([s for s in rows_by_round[round_no] if s["outcome"] == label])
                for label in OUTCOME_LABELS
                if label in token_outcomes
            },
        })

    counts = Counter(row["status"] for row in state["items"])
    passed = counts["verified_pass"]
    remaining = len(state["items"]) - passed
    pass_sessions = [s for s in rows if s["outcome"] == "verified_pass"]
    playbook_pass_sessions = [s for s in pass_sessions if s["round"] >= 9]
    pre_playbook_pass_sessions = [s for s in pass_sessions if s["round"] < 9]
    pass_keys = {key for key, outcome in attempts.items() if outcome == "verified_pass"}
    pass_minutes = sample_summary([union_seconds(timing[key]) / 60 for key in pass_keys if timing[key]])
    pass_usage = usage_summary(pass_sessions)
    pass_summary = {
        "minutes": pass_minutes,
        "tokens": sample_summary([s["usage"]["total_tokens"] for s in pass_sessions]),
        "api_tiered_usd": sample_summary([s["api_cost"]["tiered_usd"] for s in pass_sessions]),
        "api_flat_usd": sample_summary([s["api_cost"]["flat_usd"] for s in pass_sessions]),
        "playbook_api_tiered_usd": sample_summary([s["api_cost"]["tiered_usd"] for s in playbook_pass_sessions]),
        "playbook_tokens": sample_summary([s["usage"]["total_tokens"] for s in playbook_pass_sessions]),
        "pre_playbook_api_tiered_usd": sample_summary([s["api_cost"]["tiered_usd"] for s in pre_playbook_pass_sessions]),
        "usage": pass_usage,
        "means": {key: value / len(pass_sessions) for key, value in pass_usage.items() if key in (*TOKEN_FIELDS, "uncached_input_tokens")} if pass_sessions else {},
        "api_means": {
            "tiered_usd": pass_usage["api_tiered_usd"] / len(pass_sessions),
            "flat_usd": pass_usage["api_flat_usd"] / len(pass_sessions),
            "uncached_usd": pass_usage["api_uncached_usd"] / len(pass_sessions),
            "cached_usd": pass_usage["api_cached_usd"] / len(pass_sessions),
            "output_usd": pass_usage["api_output_usd"] / len(pass_sessions),
        } if pass_sessions else {},
        "missing_tokens": sorted(key[0] for key in pass_keys - matched_keys),
        "t3_timed": sorted(key[0] for key in pass_keys - matched_keys if timing[key]),
    }
    exact_spend = sum(r["dollars"] or 0 for r in rounds)
    estimates = [r["estimate"]["dollars"] for r in rounds if r["estimate"].get("dollars") is not None]
    complete_spend = all(r["billing_exact"] or r["estimate"].get("dollars") is not None for r in rounds)
    comparable = [
        r for r in rounds if r["billing_exact"] and r["outcomes"].get("verified_pass")
        and not r["running_vms"] and not r["outcomes"].get("running") and r["active_hours"]
    ]
    forecast = {}
    if comparable:
        success_total = sum(r["outcomes"]["verified_pass"] for r in comparable)
        rates = [r["dollars"] / r["outcomes"]["verified_pass"] for r in comparable]
        hours = [r["active_hours"] / r["outcomes"]["verified_pass"] for r in comparable]
        forecast = {
            "rounds": [r["round"] for r in comparable],
            "unit_low": min(rates), "unit_high": max(rates),
            "unit_mean": sum(r["dollars"] for r in comparable) / success_total,
            "dollars_low": remaining * min(rates), "dollars_high": remaining * max(rates),
            "hours_low": remaining * min(hours), "hours_high": remaining * max(hours),
        }
    total_tokens_summary = usage_summary(rows)
    pro_mult = MYPRIORS_OPENAI_PLANS[1]["multiple"]  # 19.42388749684362x on Pro 10x / Pro 20x / Pro 500
    seats = WORKSPACE_SUBSCRIPTIONS["codex_seats"]
    seats_fee = sum(s["fee_usd"] for s in seats)
    seats_api_cap = sum(s["fee_usd"] * s["multiple"] for s in seats)
    boat_plan_usd = WORKSPACE_SUBSCRIPTIONS["boat_plan_usd"]
    unit_api_all = pass_summary["api_tiered_usd"].get("mean")
    unit_api_pb = pass_summary["playbook_api_tiered_usd"].get("mean") or unit_api_all
    boat_all_spent = exact_spend + sum(estimates) if complete_spend else exact_spend
    rem_boat_low = forecast.get("dollars_low", 0.0)
    rem_boat_high = forecast.get("dollars_high", 0.0)
    rem_boat_mean = remaining * forecast["unit_mean"] if forecast else 0.0
    api_spent_tiered = total_tokens_summary["api_tiered_usd"]
    api_rem_pb = remaining * unit_api_pb if unit_api_pb else None
    api_rem_all = remaining * unit_api_all if unit_api_all else None
    api_full_clean_pb = len(state["items"]) * unit_api_pb if unit_api_pb else None
    api_full_clean_all = len(state["items"]) * unit_api_all if unit_api_all else None
    api_full_actual_pb = api_spent_tiered + api_rem_pb if api_rem_pb is not None else None
    api_full_actual_all = api_spent_tiered + api_rem_all if api_rem_all is not None else None
    economics = {
        "pricing": API_PRICING_GPT_6_2_SOL,
        "models_seen": dict(Counter(r["model"] for r in rows)),
        "mypriors_plans": [
            {
                **pl,
                "monthly_api_value_usd": pl["fee_usd"] * pl["multiple"],
                "implied_cost_ratio": 1.0 / pl["multiple"],
                "unit_amortized_all_usd": (unit_api_all / pl["multiple"]) if unit_api_all else None,
                "unit_amortized_playbook_usd": (unit_api_pb / pl["multiple"]) if unit_api_pb else None,
                "monthly_garments_all": (pl["fee_usd"] * pl["multiple"] / unit_api_all) if unit_api_all else None,
                "monthly_garments_playbook": (pl["fee_usd"] * pl["multiple"] / unit_api_pb) if unit_api_pb else None,
            }
            for pl in MYPRIORS_OPENAI_PLANS
        ],
        "api": {
            "spent_flat_usd": total_tokens_summary["api_flat_usd"],
            "spent_tiered_usd": api_spent_tiered,
            "spent_pass_usd": pass_usage["api_tiered_usd"],
            "spent_waste_quota_usd": sum(s["api_cost"]["tiered_usd"] for s in rows if s["outcome"] == "failed_quota_400"),
            "spent_quarantined_usd": sum(s["api_cost"]["tiered_usd"] for s in rows if s["outcome"] == "quarantined"),
            "spent_other_usd": sum(
                s["api_cost"]["tiered_usd"] for s in rows
                if s["outcome"] not in ("verified_pass", "failed_quota_400", "quarantined")
            ),
            "unit_pass_mean_usd": unit_api_all,
            "unit_pass_median_usd": pass_summary["api_tiered_usd"].get("median"),
            "unit_playbook_mean_usd": unit_api_pb,
            "unit_playbook_median_usd": pass_summary["playbook_api_tiered_usd"].get("median"),
            "unit_historical_loaded_logged_usd": api_spent_tiered / len(pass_sessions) if pass_sessions else None,
            "remaining_playbook_usd": api_rem_pb,
            "remaining_all_mean_usd": api_rem_all,
            "full_182_clean_playbook_usd": api_full_clean_pb,
            "full_182_clean_all_mean_usd": api_full_clean_all,
            "full_182_actual_plus_rem_playbook_usd": api_full_actual_pb,
            "full_182_actual_plus_rem_all_mean_usd": api_full_actual_all,
        },
        "subscription": {
            "codex_seats": seats,
            "codex_monthly_fee_usd": seats_fee,
            "codex_monthly_api_capacity_usd": seats_api_cap,
            "pro_subsidy_multiple": pro_mult,
            "boat_plan_monthly_usd": boat_plan_usd,
            "workspace_monthly_fixed_usd": seats_fee + boat_plan_usd,
            "spent_amortized_token_usd": api_spent_tiered / pro_mult,
            "spent_utilization_of_monthly_cap": api_spent_tiered / seats_api_cap if seats_api_cap else None,
            "unit_amortized_all_usd": unit_api_all / pro_mult if unit_api_all else None,
            "unit_amortized_playbook_usd": unit_api_pb / pro_mult if unit_api_pb else None,
            "full_182_amortized_token_low_usd": api_full_actual_pb / pro_mult if api_full_actual_pb else None,
            "full_182_amortized_token_high_usd": api_full_actual_all / pro_mult if api_full_actual_all else None,
            "full_182_workspace_cash_low_usd": seats_fee + boat_plan_usd + boat_all_spent + rem_boat_low,
            "full_182_workspace_cash_high_usd": seats_fee + boat_plan_usd + boat_all_spent + rem_boat_high,
            "full_182_workspace_cash_mean_usd": seats_fee + boat_plan_usd + boat_all_spent + rem_boat_mean,
            "full_182_single_pro100_cash_mean_usd": 100.0 + boat_plan_usd + boat_all_spent + rem_boat_mean,
            "full_182_utilization_low": api_full_actual_pb / seats_api_cap if api_full_actual_pb and seats_api_cap else None,
            "full_182_utilization_high": api_full_actual_all / seats_api_cap if api_full_actual_all and seats_api_cap else None,
        },
    }
    return {
        "as_of": as_of.isoformat(), "tracked_at": state["updated_at"], "cutoff": since.isoformat(),
        "dataset": state["dataset"], "total": len(state["items"]), "passed": passed, "remaining": remaining,
        "counts": dict(counts), "quarantine_count": len(quarantined),
        "dispatches": state.get("dispatched_delegates"), "rounds": rounds, "pass": pass_summary,
        "tokens": total_tokens_summary,
        "tokens_by_outcome": {
            label: usage_summary([s for s in rows if s["outcome"] == label]) for label in OUTCOME_LABELS
        },
        "unattributed_sessions": sum(row["outcome"] == "unknown" for row in rows),
        "missing_sessions": missing,
        "open_sessions": sum(s["open_turn"] for s in rows),
        "terminal_running": sum(not s["open_turn"] for s in rows if s["outcome"] == "running"),
        "first_worker": min((a for a, _ in all_intervals), default=as_of).isoformat(),
        "active_hours": union_seconds(all_intervals) / 3600,
        "worker_hours": sum(union_seconds(x) for x in timing.values()) / 3600,
        "calendar_hours": (as_of - min((a for a, _ in all_intervals), default=as_of)).total_seconds() / 3600,
        "boat": {
            "wallet": wallet, "subscription_hours_remaining": boat["limits"].get("planIncluded", {}).get("vmHoursRemaining"),
            "period_end": billing_limits.get("subscriptionCurrentPeriodEnd"),
            "exact_dollars": exact_spend, "estimated_dollars": sum(estimates) if estimates else None,
            "all_dollars": exact_spend + sum(estimates) if complete_spend else None,
            "unit_all": (exact_spend + sum(estimates)) / passed if complete_spend and passed else None,
        },
        "forecast": forecast,
        "economics": economics,
    }


def snapshot_arg(description: str) -> dict:
    cli = argparse.ArgumentParser(description=description)
    cli.add_argument("--metrics", type=Path, help="Use a shared, previously collected JSON snapshot.")
    args = cli.parse_args()
    return load_json(args.metrics) if args.metrics else collect_snapshot()


if __name__ == "__main__":
    print(json.dumps(collect_snapshot(), ensure_ascii=False, indent=2))
