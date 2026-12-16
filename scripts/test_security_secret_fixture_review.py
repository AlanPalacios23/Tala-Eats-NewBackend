import unittest
from unittest.mock import patch
from security_secret_fixture_review import inspect

class ExactFixtureReview(unittest.TestCase):
    def test_exact_coordinates_and_unknown_values(self):
        path="modules/integration/tests/hosted-window-lab.test.ts"
        fixture="sk_"+"test_"+"fixture"+"0"*10
        src="const client=createHostedTestClient({apiKey:'"+fixture+"',transport:mock});"
        row={"mode":"git","path":path,"line":1,"commit":"a"*40,"kind":"mock-transport-fixture"}
        at=src.index(fixture)
        # Actual scanner evidence has a one/two-character delimiter offset.
        finding={"RuleID":"stripe-access-token","StartColumn":at+2,"EndColumn":at+len(fixture)+2,"EndLine":1}
        row.update(startColumn=finding["StartColumn"],endColumn=finding["EndColumn"],endLine=1)
        with patch("security_secret_fixture_review.git",return_value=src.encode()):
            self.assertTrue(inspect(finding,"git",path,1,"a"*40,[row]))
            self.assertFalse(inspect({**finding,"StartColumn":1},"git",path,1,"a"*40,[row]))
            self.assertFalse(inspect(finding,"git",path,1,"b"*40,[row]))
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[]))
            self.assertFalse(inspect({**finding,"EndColumn":finding["EndColumn"]-1},"git",path,1,"a"*40,[row]))
        with patch("security_secret_fixture_review.git",return_value=(src+" "+fixture).encode()):
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[row]))
        with patch("security_secret_fixture_review.git",return_value=src.replace(fixture,"sk_"+"test_"+"unknown"+"0"*10).encode()):
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[row]))
        with patch("security_secret_fixture_review.git",return_value=src.replace("transport:mock","network:true").encode()):
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[row]))

    def test_generic_exact_identifier(self):
        path="modules/finance/tests/ledger.test.mjs"
        source=" const a={commandKey:'coupon-held-test-0001'};"
        start=source.index("commandKey")+1
        end=source.index("'}")+1
        finding={"RuleID":"generic-api-key","StartColumn":start,"EndColumn":end,"EndLine":1}
        row={"mode":"git","commit":"a"*40,"path":path,"line":1,"rule":"generic-api-key","kind":"operation-identifier","value":"coupon-held-test-0001","blob":"b"*40,"startColumn":start,"endColumn":end,"endLine":1}
        with patch("security_secret_fixture_review.git",side_effect=[b"b"*40,source.encode()]):
            self.assertTrue(inspect(finding,"git",path,1,"a"*40,[row]))
        with patch("security_secret_fixture_review.git",side_effect=[b"b"*40,source.replace("coupon-held-test-0001","unknown-value").encode()]):
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[row]))
        with patch("security_secret_fixture_review.git",return_value=b"c"*40):
            self.assertFalse(inspect(finding,"git",path,1,"a"*40,[row]))
        self.assertFalse(inspect({**finding,"EndColumn":end+1},"git",path,1,"a"*40,[row]))

if __name__=="__main__":
    unittest.main()
