# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path
from PyInstaller.compat import is_darwin

root = Path(SPECPATH)
icon = str(root / "build/mutuals.png")
identity = os.environ.get("MAC_SIGN_IDENTITY") if is_darwin else None
analysis = Analysis(
    [str(root / "gui.py")],
    datas=[(str(root / "build/ui"), "ui")],
    excludes=["tkinter"],
)
pyz = PYZ(analysis.pure)
exe = EXE(
    pyz, analysis.scripts, [], exclude_binaries=True,
    name="Mutuals", console=False, icon=icon, upx=False,
    codesign_identity=identity,
)
folder = COLLECT(exe, analysis.binaries, analysis.datas, name="Mutuals", upx=False)
if is_darwin:
    app = BUNDLE(
        folder, name="Mutuals.app", icon=icon,
        bundle_identifier="io.github.chinemeremchigbo.mutuals",
        info_plist={"NSHighResolutionCapable": True, "CFBundleShortVersionString": os.getenv("APP_VERSION","0.1.0")},
    )
