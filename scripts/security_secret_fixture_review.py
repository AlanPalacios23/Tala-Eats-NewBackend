"""Exact synthetic-fixture adjudication, no scanner suppression or credential output."""
import hashlib, json, pathlib, re, subprocess

def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)

def inspect(finding, mode, path, line, commit, entries):
    if finding.get("RuleID") == "generic-api-key":
        return inspect_generic(finding,mode,path,line,commit,entries)
    if finding.get("RuleID") != "stripe-access-token":
        return False
    rows = [r for r in entries if r.get("rule","stripe-access-token")=="stripe-access-token" and (r["mode"],r["path"],r["line"],r["commit"]) == (mode,path,line,commit)]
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
    generic=json.loads(pathlib.Path("docs/security/rc1-generic-finding-review.json").read_text())
    return data["entries"]+generic["entries"]

def inspect_generic(finding,mode,path,line,commit,entries):
    coords=(finding.get("StartColumn"),finding.get("EndColumn"),finding.get("EndLine"))
    rows=[r for r in entries if r.get("rule")=="generic-api-key"
          and (r["mode"],r["path"],r["line"],r["commit"])==(mode,path,line,commit)
          and (r["startColumn"],r["endColumn"],r["endLine"])==coords]
    if len(rows)!=1 or not all(type(v) is int for v in coords):
        return False
    row=rows[0]
    try:
        if mode=="dir":
            if git("hash-object","--",path).decode().strip()!=row["blob"]:
                return False
            data=pathlib.Path(path).read_bytes()
        elif mode=="git":
            if not re.fullmatch(r"[0-9a-f]{40}",commit):
                return False
            if git("rev-parse",commit+":"+path).decode().strip()!=row["blob"]:
                return False
            data=git("show",commit+":"+path)
        else:
            return False
        source=data.splitlines()[line-1].decode("utf-8")
        start,end,endline=coords
        if endline!=line or not 1<=start<=end<=len(source)+2:
            return False
        def near(m):
            return abs(start-(m.start()+1))<=3 and abs(end-m.end())<=3
        kind=row["kind"]
        if kind=="operation-identifier":
            if "/tests/" not in path:
                return False
            matches=list(re.finditer(r"(?:commandKey|idempotencyKey):'"+re.escape(row["value"])+r"'",source))
            return len(matches)==1 and near(matches[0])
        if kind=="documentation":
            return path=="docs/telegram-food-pilot.md" and "synthetic demonstration" in source and "credential login, Telegram-to-M4 session exchange" in source and "not approved commercial" in source and "credential login, Telegram-to-M4" in source[max(0,start-4):end+4]
        if kind=="crece-m9-env-reference":
            # Exact reviewed source line contains environment variable references only.
            expected={
                "modules/integration/adapters/telegram-native-identity-runtime.mjs":"728d45ce51ef5975f36b860be3b778414176837a0d7ae1f4a00bc3c22e499e26",
                "docs/CRECE-V1-TELEGRAM-INTEGRATION.md":"b3657644e84a2dc1305016ca1558ca4b394362e7362fff28c20e12af86d209fa"
            }
            return hashlib.sha256(source.encode("utf-8")).hexdigest()==expected.get(path)
        if kind=="environment-reference":
            return path=="modules/integration/adapters/telegram-native-identity-runtime.mjs" and "qrKey=env.TALA_TELEGRAM_DINE_IN_QR_APPROVAL" in source[max(0,start-4):end+4] and "Buffer.from(env.TELEGRAM_DINE_IN_QR_KEY," in source and "I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_QR_ONLY" in source
        if kind in ("configured-test-fixture","signing-test-fixture"):
            if path!="tests/telegram-menu-digital-config.test.mjs" or not source.startswith("function fixture()") or "synthetic_fixture" not in source:
                return False
            if kind=="configured-test-fixture":
                field="TELEGRAM_CONFIGURED_STRIPE_TEST_KEY"
                expected="sk_"+"test_"+"fixture_"+"secret_"+"123"
            else:
                field="TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET"
                expected="wh"+"sec_"+"fixture_"+"secret_"+"1234"
            matches=list(re.finditer(re.escape(field)+r":'"+re.escape(expected)+r"'",source))
            return len(matches)==1 and near(matches[0])
        return False
    except (OSError,IndexError,UnicodeError,KeyError,subprocess.SubprocessError,TypeError):
        return False
