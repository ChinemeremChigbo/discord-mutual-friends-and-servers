"""Compatibility launcher for the original graph viewer command."""
import sys

from gui import main

if __name__ == "__main__":
    main(["--graph", *sys.argv[1:]])
