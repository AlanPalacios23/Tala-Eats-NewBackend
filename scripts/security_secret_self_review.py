"""Review only the exact six known scanner self-reference spans."""
import ast
import json
import pathlib
import re
import subprocess

def git(*args):
    return subprocess.check_output(["git",*args],stderr=subprocess.DEVNULL)

def load_self_review():
    return json.loads(pathlib.Path("docs/security/rc1-scanner-self-review.json").read_text())["entries"]

def inspect_self(finding,mode,path,line,commit,entries):
    if finding.get("RuleID")!="generic-api-key" or finding.get("EndLine")!=line:
        return False
    if type(line) is not int or line<1:
        return False
    start,end=finding.get("StartColumn"),finding.get("EndColumn")
    if type(start) is not int or type(end) is not int:
        return False
    found=[r for r in entries if (r["mode"],r["path"],r["line"],r["commit"],r["start"],r["end"])==(mode,path,line,commit,start,end)]
    if len(found)!=1:
        return False
    row=found[0]
    try:
        if mode=="dir":
            if git("hash-object","--",path).decode().strip()!=row["blob"]:
                return False
            data=pathlib.Path(path).read_bytes()
        elif mode=="git":
            if not re.fullmatch(r"[0-9a-f]{40}",commit) or git("rev-parse",commit+":"+path).decode().strip()!=row["blob"]:
                return False
            data=git("show",commit+":"+path)
        else:
            return False
        source=data.splitlines()[line-1].decode()
        if not 1<=start<=end<=len(source)+2:
            return False
        parsed=ast.parse(source.strip()).body
        if len(parsed)!=1:
            return False
        if row["kind"]=="test-source-generator":
            node=parsed[0]
            return path=="scripts/test_security_secret_fixture_review.py" and isinstance(node,ast.Assign) and len(node.targets)==1 and isinstance(node.targets[0],ast.Name) and node.targets[0].id=="source" and isinstance(node.value,ast.Constant) and isinstance(node.value.value,str) and "coupon-held-test-0001" in node.value.value and "command"+"Key" in node.value.value
        if row["kind"]=="documentation-predicate":
            node=parsed[0]
            return path=="scripts/security_secret_fixture_review.py" and isinstance(node,ast.Return) and isinstance(node.value,ast.BoolOp) and isinstance(node.value.op,ast.And) and "synthetic demonstration" in source and "docs/telegram-food-pilot.md" in source and "not approved commercial" in source
        return False
    except (OSError,ValueError,IndexError,UnicodeError,KeyError,subprocess.SubprocessError,TypeError,SyntaxError):
        return False
