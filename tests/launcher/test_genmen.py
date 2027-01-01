"""The FCC license report's page read by the launcher (python3 tests/launcher/test_genmen.py)"""
import importlib.util, os
here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("fork", os.path.join(here, "..", "..", "tools", "jarff.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
page = open(os.path.join(here, "genmen_gmrs.html")).read()
r = m.genmen_parse(page, "wzzz999")
assert r["found"] and r["licenses"][0]["code"] == "ZA" and r["licenses"][0]["licensee"] == "Doe, Jane", r
assert not m.genmen_parse(page, "WZZZ998")["found"]
n = m.genmen_parse('"WZZZ999" No Match for this Callsign in the Database!', "WZZZ999")
assert n["nomatch"] and not n["found"]
assert m.genmen_parse(page.replace("General Mobile Radio (GMRS) [ZA]", "Amateur [HA]"), "WZZZ999")["licenses"][0]["code"] == "HA"
print("genmen: 4 checks ok")
