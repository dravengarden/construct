#!/usr/bin/env python3
"""Checks the Host as an installed iOS app on a bare Mac: no Nix, no secret, no private host.

    gate.py --suite probe|pwa --out DIR --cache DIR [--budget-s N]

`pwa` builds the Host with a pinned Bun, serves it with invented data on 127.0.0.1, creates a
Simulator, adds the Host to its Home Screen with Safari, looks at both ends of the screen, and
reads the performance records of the installed app.
Writes `gate.json` with exact counts and `screenshots/*.png`. Exit 0 is green, 1 is a failure,
2 means the time ran out.
"""
import argparse
import contextlib
import hashlib
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
BUN = (
    "https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/bun-darwin-aarch64.zip",
    "f194c2c97c18cf3b1e55b5be86bcc6f31d8fb614e196da266986df44027e6e67",
    "bun-darwin-aarch64/bun",
)
# The versions lay out installed apps differently. Apple serves the runtime of a missing one.
IOS = {27: "27.2", 26: "26.5"}
TESTS = len(IOS)


class OutOfTime(Exception):
    pass


class Gate:
    def __init__(self, args):
        self.out, self.cache = Path(args.out).resolve(), Path(args.cache).resolve()
        self.deadline = time.monotonic() + args.budget_s
        self.step, self.notes = "preflight", []

    def left(self):
        left = self.deadline - time.monotonic()
        if left < 5:
            raise OutOfTime
        return left

    def run(self, step, argv, env=None, check=True):
        self.step = step
        with open(self.out / f"{step}.log", "ab") as log:
            try:
                code = subprocess.run(
                    [str(a) for a in argv], cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                    stdout=log, stderr=log, timeout=self.left(), check=False,
                ).returncode
            except subprocess.TimeoutExpired as err:
                raise OutOfTime from err
        text = (self.out / f"{step}.log").read_text("utf-8", "replace")
        if check and code:
            raise RuntimeError(text[-1500:])
        return code, text

    def bun(self):
        url, sha256, member = BUN
        home = self.cache / f"bun-{sha256[:12]}"
        if not (home / member).exists():
            self.step = "install-bun"
            self.cache.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=self.cache) as scratch:
                archive, tree = Path(scratch) / "bun.zip", Path(scratch) / "tree"
                with urllib.request.urlopen(url, timeout=60) as source:
                    archive.write_bytes(source.read())
                digest = hashlib.sha256(archive.read_bytes()).hexdigest()
                if digest != sha256:
                    raise RuntimeError(f"bun has sha256 {digest}")
                subprocess.run(["ditto", "-xk", archive, tree], check=True)
                shutil.rmtree(home, ignore_errors=True)
                tree.rename(home)
        return home / member

    def device(self, major):
        """The newest runtime of an iOS version and its newest phone, or None."""
        listing = json.loads(subprocess.check_output(["xcrun", "simctl", "list", "-j", "runtimes"]))
        found = []
        for runtime in listing["runtimes"]:
            version = [int(n) for n in runtime["version"].split(".")]
            kinds = [k for k in runtime["supportedDeviceTypes"] if re.fullmatch(r"iPhone \d+ Pro", k["name"])]
            if runtime["isAvailable"] and runtime["platform"] == "iOS" and version[0] == major and kinds:
                kind = max(kinds, key=lambda k: int(k["name"].split()[1]))
                found.append((version, runtime["version"], runtime["identifier"], kind["identifier"]))
        return max(found)[1:] if found else None

    def pwa(self, report):
        bun = self.bun()
        env = {
            **{k: os.environ[k] for k in ("HOME", "TMPDIR", "USER") if k in os.environ},
            "PATH": f"{bun.parent}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "BUN_INSTALL_CACHE_DIR": str(self.cache / "bun-packages"),
        }
        install = [bun, "install", "--frozen-lockfile", "--ignore-scripts"]
        self.run("packages", install, env)
        self.run("packages", [*install, "--cwd", ROOT / "packages"], env)
        self.run("host", [bun, "--bun", "x", "vite", "build", "--config", "host/vite.config.ts"], env)
        self.run("project", ["xcodegen", "--spec", HERE / "project.yml", "--project", HERE], env)
        derived = self.cache / "derived"
        project = ["xcodebuild", "-project", HERE / "Gate.xcodeproj", "-scheme", "Gate", "-derivedDataPath", derived]
        self.run("build", [*project, "-destination", "generic/platform=iOS Simulator", "ARCHS=arm64", "build-for-testing"], env)
        for major, build in IOS.items():
            if not self.device(major):
                self.run("runtime", ["xcodebuild", "-downloadPlatform", "iOS", "-buildVersion", build])
            found = self.device(major)
            if not found:
                raise RuntimeError(f"iOS {major} has no Simulator with an iPhone Pro")
            self.phone(report, env, bun, project, *found)

    def phone(self, report, env, bun, project, version, runtime, kind):
        """Runs the tests on one new Simulator with a server of its own."""
        out = self.out / f"ios-{version}"
        (out / "screenshots").mkdir(parents=True, exist_ok=True)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.step = f"simulator-{version}"
        udid = subprocess.check_output(["xcrun", "simctl", "create", "construct-gate", kind, runtime], text=True).strip()
        state = tempfile.mkdtemp()
        served = self.out / f"server-{version}.log"
        with open(served, "wb") as log:
            server = subprocess.Popen(
                [bun, HERE / "serve.ts", str(port), state], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            )
        try:
            self.run(f"simulator-{version}", ["xcrun", "simctl", "bootstatus", udid, "-b"])
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=10):
                pass
            code, text = self.run(
                f"pwa-{version}", [*project, "-destination", f"id={udid}", "ARCHS=arm64", "test-without-building"],
                {**env, "TEST_RUNNER_GATE_ORIGIN": f"http://127.0.0.1:{port}", "TEST_RUNNER_GATE_OUT": str(out)}, check=False,
            )
            passed = len(re.findall(r"^Test Case .* passed \(", text, re.M))
            failed = len(re.findall(r"^Test Case .* failed \(", text, re.M))
            report["tests_passed"] += passed
            report["tests_failed"] += failed
            report["tests_skipped"] -= passed + failed
            self.notes += [f"iOS {version}: {line}" for line in re.findall(r"^BAND 50-.*|^STATUS .*|^.*error: .*", text, re.M)[:10]]
            if code and not failed:
                raise RuntimeError(text[-1500:])
            if not failed:
                self.measured(version, Path(state) / "telemetry")
        finally:
            for shot in (out / "screenshots").glob("*.png"):
                subprocess.run(["sips", "-Z", "900", shot], check=False, stdout=subprocess.DEVNULL)
            server.terminate()
            for verb in ("shutdown", "delete"):
                subprocess.run(["xcrun", "simctl", verb, udid], check=False)
            shutil.rmtree(state, ignore_errors=True)

    def measured(self, version, stream):
        """The installed app must have reported its gesture and its visible time."""
        rows = [json.loads(line) for file in stream.glob("active-*.jsonl") for line in file.read_text().splitlines()]
        rows = [(r["event_name"], r["attributes"]) for r in rows if r.get("event_name", "").startswith("perf.")]
        (self.out / f"perf-{version}.log").write_text("\n".join(json.dumps(r) for r in rows))
        app = [name for name, attrs in rows if attrs.get("engine") == "webkit" and attrs.get("pwa") is True]
        self.notes.append(f"iOS {version} measured: {', '.join(sorted(set(app)))}")
        for name in ("perf.pan_frame", "perf.page"):
            if name not in app:
                raise RuntimeError(f"iOS {version}: the installed app reported no {name}")


def main(args):
    gate = Gate(args)
    gate.out.mkdir(parents=True, exist_ok=True)
    report = {"tests_passed": 0, "tests_failed": 0, "tests_skipped": TESTS if args.suite == "pwa" else 0}
    code = 1
    try:
        if platform.system() != "Darwin":
            raise RuntimeError("this gate needs a Mac")
        if args.suite == "pwa":
            gate.pwa(report)
        else:
            gate.run("probe", ["xcrun", "simctl", "list", "runtimes"])
            gate.run("probe", ["/opt/homebrew/bin/xcodegen", "--version"], check=False)
            gate.notes.append((gate.out / "probe.log").read_text()[-1500:])
        code = 1 if report["tests_failed"] else 0
    except OutOfTime:
        code = 2
    except Exception as err:  # The report names every failure.
        gate.notes.append(f"{type(err).__name__}: {err}")
    report.update(
        step=gate.step if code else args.suite, ok=code == 0, complete=code == 0 and report["tests_skipped"] == 0,
        notes=gate.notes[:60],
    )
    (gate.out / "gate.json").write_text(json.dumps(report, indent=1))
    with contextlib.suppress(OSError):
        print(json.dumps(report))
    return code


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", choices=["probe", "pwa"], required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--cache", required=True)
    parser.add_argument("--budget-s", type=int, default=720)
    sys.exit(main(parser.parse_args()))
