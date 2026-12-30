"""Output locations shared by the Discord CLI and the offline viewer."""
import os
from pathlib import Path
from typing import Optional

DEFAULT_OUTPUT_DIR = "output"
SERVER_INFO = "server_info.json"


def default_output_path() -> str:
    return str(Path(__file__).resolve().parent / DEFAULT_OUTPUT_DIR)


def normalize_output_path(path: Optional[str]) -> str:
    return os.path.abspath(os.path.expanduser(path or default_output_path()))
