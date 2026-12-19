"""Run one local workerd probe against a tea-fabrika checkout."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


def setup_source(host: Path, worker: Path) -> str:
    """Reuse the repo's existing worker setup and observer helpers, without its tests."""
    source = (host / "Runner.integration.test.ts").read_text()
    try:
        prefix = source[:source.index("// ---- C0: the platform")]
        # Omit the program imports used only by the original tests.
        setup = (prefix[:prefix.index("import { Process, Program")]
                 + prefix[prefix.index("import { Deployed, deployed }"):])
    except ValueError as exc:
        raise SystemExit("Expected the runner test fixture at fc4abe6c7.") from exc

    for module in ("deploy.test-support.ts", "http-calls.test-support.ts"):
        setup = setup.replace(f'from "./{module}"', f"from {json.dumps(str(host / module))}")
    main = 'join(import.meta.dirname, "runner-worker.test-support.ts")'
    if setup.count(main) != 1 or 'dev: { host: "127.0.0.1"' not in setup:
        raise SystemExit("Expected the loopback-only worker fixture at fc4abe6c7.")
    return setup.replace(main, json.dumps(str(worker)))


def main() -> int:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("checkout", nargs="?", type=Path, default=Path.cwd(),
                     help="Path to the checkout, defaulting to the current directory.")
    cli.add_argument("--retry", action="store_true",
                     help="Fail the alarm handler before the guard, about 190 s.")
    args = cli.parse_args()
    here = Path(__file__).resolve().parent
    program = args.checkout.resolve() / "kalfa/program"
    host = program / "src/cloudflare"
    if not (program / "node_modules").is_dir() or not (host / "Runner.integration.test.ts").is_file():
        cli.error("Pass the root of a tea-fabrika checkout with dependencies installed.")

    with TemporaryDirectory(prefix="runner-check-") as folder:
        root = Path(folder)
        # Vitest needs to resolve the package's own versions of Effect, Vitest and Ledger.
        (root / "node_modules").symlink_to(program / "node_modules", target_is_directory=True)
        worker = host / "runner-worker.test-support.ts"
        case = "retry" if args.retry else "probe"
        if args.retry:
            wrapper = (here / "inject.ts").read_text().replace('"FIXTURE"', json.dumps(str(worker)))
            worker = root / "inject.ts"
            worker.write_text(wrapper)
        test = root / "Wakes.integration.test.ts"
        test.write_text(setup_source(host, worker) + (here / f"{case}.ts").read_text())
        result = subprocess.run([
            "nice", "-n", "15", "pnpm", "--dir", str(program), "exec", "vitest", "run",
            "--config", str(program / "vitest.integration.config.ts"),
            "--root", str(root), "--no-cache", test.name,
        ])
        report = root / f"{case}.json"
        if report.is_file():
            print(report.read_text())
        return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
