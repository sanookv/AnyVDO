"""Build reviewed pure Python sources with network and child processes denied.

Only the explicitly reviewed, checksum-pinned archives below are accepted.
No compiler, shell, external setup requirement or remote build backend can run.
"""
import hashlib
import os
import runpy
import sys
import tarfile
import platform
from pathlib import Path

APPROVED = {
    'encodec-0.1.1.tar.gz': '36dde98ccfe6c51a15576476cadfcb3b35a63507b8b8555abd69889a6fba6772',
    'antlr4-python3-runtime-4.9.3.tar.gz': 'f224469b4168294902bb1efa80a8bf7855f24c99aef99cbefc1bcd3cce77881b',
    'transformers-stream-generator-0.0.5.tar.gz': '271deace0abf9c0f83b36db472c8ba61fdc7b04d1bf89d845644acac2795ed57',
}


def guard(event, args):
    if (event.startswith('socket.') and event != 'socket.gethostname') or event in {'subprocess.Popen', 'os.system', 'os.exec', 'os.posix_spawn', 'os.spawn'}:
        raise RuntimeError('Offline pure Python build: network and child processes are disabled')


sys.addaudithook(guard)
if sys.platform == 'win32':
    # Python's platform fallback otherwise executes cmd.exe /c ver when WMI is
    # unavailable. Obtain the same information from the local Win32 API.
    version = sys.getwindowsversion()
    platform._uname_cache = platform.uname_result('Windows', '', str(version.major),
                                                 f'{version.major}.{version.minor}.{version.build}', 'AMD64')
archive = Path(sys.argv[1]).resolve()
destination = Path(sys.argv[2]).resolve()
if APPROVED.get(archive.name) != hashlib.sha256(archive.read_bytes()).hexdigest():
    raise RuntimeError('Unreviewed archive or checksum mismatch')
# -I -S disables user startup hooks. Add only this environment's packages after
# installing the audit hook; do not process .pth files.
site_packages = Path(sys.executable).parent.parent / 'Lib' / 'site-packages'
sys.path.insert(0, str(site_packages))
stage = archive.parent / (archive.name + '.build')
stage.mkdir(exist_ok=False)
try:
    with tarfile.open(archive) as source:
        for member in source.getmembers():
            target = (stage / member.name).resolve()
            if not target.is_relative_to(stage) or member.issym() or member.islnk() or not (member.isfile() or member.isdir()):
                raise RuntimeError('Unsafe archive entry')
        source.extractall(stage, filter='data')
    directories = list(stage.iterdir())
    if len(directories) != 1 or not directories[0].is_dir():
        raise RuntimeError('Unexpected source layout')
    os.chdir(directories[0])
    sys.path.insert(0, str(directories[0]))
    sys.argv = ['setup.py', 'bdist_wheel', '--dist-dir', str(destination)]
    runpy.run_path('setup.py', run_name='__main__')
finally:
    import shutil
    os.chdir(archive.parent)
    shutil.rmtree(stage)
