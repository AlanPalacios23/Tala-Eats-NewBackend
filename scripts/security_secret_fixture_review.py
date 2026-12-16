"""Exact synthetic-fixture adjudication, no scanner suppression or credential output."""
import json, pathlib, re, subprocess

def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)

def inspect(finding, mode, path, line, commit, entries):
    if finding.get("RuleID") != "stripe-access-token":
        return False
    rows = [r for r in entries if (r["mode"],r["path"],r["line"],r["commit"]) == (mode,path,line,commit)]
    if len(rows) != 1:
        return False
    row=rows[0]
    try:
        if mode == "dir":
            if git("hash-object","--",path).decode().strip() != row["blob"]:
                return False
            content=pathlib.Path(path).read_bytes()
        elif mode == "git":
            if not re.fullmatch(r"[0-9a-f]{40}",commit):
                return False
            content=git("show",commit+":"+path)
        else:
            return False
        source=content.splitlines()[line-1].decode("utf-8")
        # Verify the exact scanner-reported span, not just the presence of a fixture nearby.
        start,end=finding.get("StartColumn"),finding.get("EndColumn")
        if finding.get("EndLine") != line or type(start) is not int or type(end) is not int or not 1<=start<=end<=len(source):
            return False
        fragment=source[start-1:end].strip("'\"")
        literals=list(re.finditer(r"apiKey:\s*['\"]((?:sk|rk)_test_[A-Za-z0-9_]+)['\"]",source))
        if len(literals)!=1 or fragment!=literals[0].group(1):
            return False
        if row["kind"]=="mock-transport-fixture":
            return fragment=="sk_"+"test_"+"fixture"+"0"*10 and bool(re.search(r"\btransport\s*[:,}]",source))
        if row["kind"]=="rejected-restricted-fixture":
            suffix=fragment[8:]
            return fragment.startswith("rk_"+"test_") and len(suffix)==15 and suffix==suffix[:3]*5 and bool(re.search(r"fail\(\(\)=>new StripeTestClient",source))
        return False
    except (OSError,IndexError,UnicodeError,KeyError,subprocess.SubprocessError,TypeError):
        return False

def load_entries():
    data=json.loads(pathlib.Path("docs/security/rc1-stripe-fixture-review.json").read_text())
    return data["entries"]
