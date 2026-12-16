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
        if finding.get("EndLine") != line or type(start) is not int or type(end) is not int or not 0<=start<=end<=len(source)+1:
            return False
        # The pinned scanner's observed coordinates are part of the exact review.
        # Its report differs from source string indexing by delimiter offsets.
        # Require the exact recorded coordinates, a single Stripe-shaped literal
        # on this line, and a tight bound around the reviewed literal.
        if (start,end,finding.get("EndLine")) != (row.get("startColumn"),row.get("endColumn"),row.get("endLine")):
            return False
        literals=list(re.finditer(r"apiKey:\s*['\"]((?:sk|rk)_test_[A-Za-z0-9_]+)['\"]",source))
        stripe_values=list(re.finditer(r"(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+",source))
        if len(literals)!=1 or len(stripe_values)!=1:
            return False
        literal=literals[0]
        fragment=literal.group(1)
        left,right=literal.span(1)
        if stripe_values[0].span()!=(left,right) or abs(start-(left+1))>2 or abs(end-right)>3:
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
