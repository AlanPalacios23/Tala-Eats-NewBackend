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

if __name__=="__main__":
    unittest.main()
