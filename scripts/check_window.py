"""Open the app from source in a hidden window. If it hangs, show where and stop."""
import faulthandler
import runpy
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root))
faulthandler.dump_traceback_later(120, exit=True)
sys.argv = ["gui.py", "--verify-ui"]
runpy.run_path(str(root / "gui.py"), run_name="__main__")
print("The window loaded")
