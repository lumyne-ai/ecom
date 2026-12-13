# Copyright (c) 2023 The Brave Authors. All rights reserved.
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.


import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile

from os.path import join

import override_utils

from brave_chromium_utils import get_src_dir
from sign_binaries import sign_binaries


@override_utils.override_function(globals())
def _ParseOptions(original_function):
    options = original_function()
    prefix = 'ecom-certum-run='
    runs = [arg[len(prefix):] for arg in sys.argv[1:] if arg.startswith(prefix)]
    if len(runs) > 1 or (runs and not re.fullmatch(r'windows-release-[A-Za-z0-9]+', runs[0])):
        raise ValueError('Invalid Windows signing run')
    options.ecom_certum_request = None
    if runs:
        run = os.path.join(os.path.dirname(get_src_dir()), runs[0])
        with open(os.path.join(run, 'certum-request.json'), encoding='utf-8') as stream:
            options.ecom_certum_request = json.load(stream)
        options.ecom_certum_request['run'] = run
    return options


def sign_release_files(request, paths):
    script = os.path.join(get_src_dir(), 'brave', 'ecom', 'windows-authenticode.mjs')
    subprocess.run([request['node'], script, 'sign', *paths], check=True)


@override_utils.override_function(globals())
def main(original_function, options):
    # Each attempt owns a fresh tree. Existing staging paths may still be held
    # by Windows build input readers while the archive action is running.
    previous = options.staging_dir
    os.makedirs(previous, exist_ok=True)
    scratch = tempfile.mkdtemp(prefix='ecom-installer-', dir=previous)
    options.staging_dir = scratch
    try:
        result = original_function(options)
    except Exception:
        print('Ecom installer diagnostic staging: ' + os.path.abspath(scratch),
              file=sys.stderr)
        raise
    else:
        def remove_readonly(function, filename, _error):
            os.chmod(filename, stat.S_IREAD | stat.S_IWRITE)
            function(filename)
        try:
            shutil.rmtree(scratch, onerror=remove_readonly)
        except OSError as error:
            # Archive outputs are complete. A Windows reader may retain a DLL
            # handle briefly; preserve only this owned tree for later cleanup.
            print('Ecom installer cleanup deferred: {} ({})'.format(
                os.path.abspath(scratch), error), file=sys.stderr)
        return result
    finally:
        options.staging_dir = previous


@override_utils.override_function(globals())
def CopyAllFilesToStagingDir(original_function, config, distribution,
                             staging_dir, build_dir, enable_hidpi,
                             include_snapshotblob, include_dxc, component_build,
                             component_ffmpeg_build, verbose):
    original_function(config, distribution, staging_dir, build_dir,
                      enable_hidpi, include_snapshotblob, include_dxc,
                      component_build, component_ffmpeg_build, verbose)
    brave_extension_locales_src_dir_path = os.path.realpath(
        os.path.join(get_src_dir(), 'brave', 'components', 'brave_extension',
                     'extension', 'brave_extension', '_locales'))
    CopyExtensionLocalization('brave_extension',
                              brave_extension_locales_src_dir_path, config,
                              staging_dir, g_archive_inputs)


@override_utils.override_function(globals())
def GetPrevVersion(_, build_dir, _temp_dir, last_chrome_installer, output_name):
    # We override GetPrevVersion because it has an unwanted side effect. The
    # `temp_dir` it gets passed is actually the staging directory. The original
    # GetPrevVersion places the previous version's chrome.dll inside this
    # directory. But because it is the staging directory, the DLL then ends up
    # in (chrome.7z in) Brave's installation directory when the delta gets
    # applied. The next delta then sees an unexpected file hash and aborts.
    # The new implementation here returns the previous version without side
    # effects.

    if not last_chrome_installer:
        return ''
    lzma_exec = GetLZMAExec(build_dir)
    prev_archive_file = os.path.join(last_chrome_installer,
                                     output_name + ARCHIVE_SUFFIX)
    chrome_dll_glob = os.path.join(CHROME_DIR, '*', 'chrome.dll')
    cmd = [lzma_exec, 'l', '-slt', prev_archive_file, chrome_dll_glob]
    try:
        output = subprocess.check_output(cmd,
                                         stderr=subprocess.STDOUT,
                                         text=True)
    except subprocess.CalledProcessError as e:
        # pylint: disable=raise-missing-from
        raise Exception("Error while running cmd: %s\n"
                        "Exit code: %s\n"
                        "Command output:\n%s" % (e.cmd, e.returncode, e.output))
    prefix, suffix = chrome_dll_glob.split('*')
    pattern = re.escape(prefix) + r'(\d+\.\d+\.\d+\.\d+)' + re.escape(suffix)
    match = re.search(pattern, output)
    assert match, "Could not find " + pattern + " in output:\n" + output
    return match.group(1)


@override_utils.override_function(globals())
def CreateArchiveFiles(original_function, options, staging_dir, current_version,
                       prev_version):
    # At least as of this writing, `current_version` and `prev_version` are
    # actually two-tuple build numbers y.z, not four-tuple version numbers
    # w.x.y.z.
    current_version_full = BuildVersion()
    request = options.ecom_certum_request
    if request:
        chrome = os.path.join(staging_dir, CHROME_DIR)
        version = os.path.join(chrome, current_version_full)
        native_names = {'ecom.exe', 'ecomupdater.exe', 'chrome.dll',
                        'chrome_elf.dll', 'chrome_child.dll',
                        'chrome_renderer.dll', 'chrome_proxy.exe'}
        staged = [os.path.join(root, name)
                  for root, _, names in os.walk(chrome)
                  for name in names if name.lower() in native_names]
        if not staged:
            raise ValueError('No staged Ecom native binaries')
        sign_release_files(request, staged)
        hashes = {}
        for name, file in {
            'exeSha256': os.path.join(chrome, 'Ecom.exe'),
            'frameworkSha256': os.path.join(version, 'chrome.dll'),
            'updaterSha256': os.path.join(version, 'EcomUpdater.exe'),
        }.items():
            with open(file, 'rb') as stream:
                digest = hashlib.sha256()
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
                hashes[name] = digest.hexdigest()
        with open(os.path.join(request['run'], 'signed-native.json'),
                  'w', encoding='utf-8') as stream:
            json.dump(hashes, stream)
    else:
        SignAndCopyPreSignedBinaries(options.skip_signing, options.output_dir,
                                     staging_dir, current_version_full)
    return original_function(options, staging_dir, current_version,
                             prev_version)


@override_utils.override_function(globals())
def PrepareSetupExec(original_function, options, current_version, prev_version):
    request = options.ecom_certum_request
    if request:
        if options.setup_exe_format in ('DIFF', 'FULL'):
            raise ValueError('Certum release expects the compressed setup resource')
        previous = options.build_dir
        staging = tempfile.mkdtemp(prefix='ecom-setup-', dir=request['run'])
        try:
            setup = shutil.copy2(os.path.join(previous, SETUP_EXEC), staging)
            sign_release_files(request, [setup])
            options.build_dir = staging
            return original_function(options, current_version, prev_version)
        finally:
            options.build_dir = previous
            shutil.rmtree(staging)
    if options.skip_signing:
        return original_function(options, current_version, prev_version)
    build_dir_before = options.build_dir
    options.build_dir = join(options.build_dir, 'presigned_binaries')
    try:
        return original_function(options, current_version, prev_version)
    finally:
        options.build_dir = build_dir_before


def CopyExtensionLocalization(extension_name, locales_src_dir_path, config,
                              staging_dir, g_archive_inputs):
    """Copies extension localization files from locales_src_dir_path to
    \\<out_gen_dir>\\chrome\\installer\\mini_installer\\mini_installer
    \\temp_installer_archive\\Chrome-bin\\<version>\\resources\\extension_name
    \\_locales
    """
    locales_dest_path = staging_dir
    locales_dest_path = os.path.join(
        locales_dest_path, config.get('GENERAL', 'brave_resources.pak'),
        'resources', extension_name, '_locales')
    locales_dest_path = os.path.realpath(locales_dest_path)
    shutil.rmtree(locales_dest_path, ignore_errors=True)
    shutil.copytree(locales_src_dir_path, locales_dest_path)
    # The "nb" locale is a subset of "no". Chromium uses the former, while
    # Transifex uses the latter. To integrate with Transifex, our code renames
    # "nb" to "no". But we still need to present "nb" to Chromium. The following
    # code achieves this:
    os.rename(os.path.join(locales_dest_path, 'no'),
              os.path.join(locales_dest_path, 'nb'))
    # Files are copied, but we need to inform g_archive_inputs about that
    for root, _, files in os.walk(locales_dest_path):
        for name in files:
            rel_dir = os.path.relpath(root, locales_dest_path)
            rel_file = os.path.join(rel_dir, name)
            candidate = os.path.join('.', 'resources', extension_name,
                                     '_locales', rel_file)
            g_archive_inputs.append(candidate)


def SignAndCopyPreSignedBinaries(skip_signing, output_dir, staging_dir,
                                 current_version):
    if not skip_signing:
        sign_binaries(staging_dir)
        # Copy pre-signed files into the staging directory. This is important
        # when Widevine host verification is enabled, because it ensures that
        # the associated .sig files remain valid.
        src_dir = os.path.join(output_dir, 'presigned_binaries')
        chrome_dir = os.path.join(staging_dir, CHROME_DIR)
        version_dir = os.path.join(chrome_dir, current_version)
        shutil.copy(os.path.join(src_dir, 'Ecom.exe'), chrome_dir)
        shutil.copy(os.path.join(src_dir, 'chrome.dll'), version_dir)
