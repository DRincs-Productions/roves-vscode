import * as fs from 'fs';
import * as path from 'path';
import AdmZip = require('adm-zip');

const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK = 0o120000;

/**
 * Extracts `zipPath` into `destDir`, synchronously and atomically: everything is written to a
 * sibling `.partial` folder first and only renamed into place once complete, so an interrupted
 * extraction is never mistaken for a cached package.
 *
 * Unix modes are kept (adm-zip's `keepOriginalPermission`; without it every file becomes 0666
 * and the CEF player's executables lose their `+x`), and symlink entries (Info-ZIP `-y` and
 * `ditto` zips store them as links, e.g. inside macOS frameworks) are recreated as links on
 * macOS/Linux instead of plain files holding the target path.
 */
export function extractZip(zipPath: string, destDir: string): void {
	const partialDir = `${destDir}.partial`;
	fs.rmSync(partialDir, { recursive: true, force: true });
	fs.rmSync(destDir, { recursive: true, force: true });

	const zip = new AdmZip(zipPath);
	zip.extractAllTo(partialDir, /* overwrite */ true, /* keepOriginalPermission */ true);

	if (process.platform !== 'win32') {
		for (const entry of zip.getEntries()) {
			if (((entry.attr >>> 16) & UNIX_FILE_TYPE_MASK) !== UNIX_SYMLINK) {
				continue;
			}
			const linkPath = path.resolve(partialDir, entry.entryName);
			if (!linkPath.startsWith(path.resolve(partialDir) + path.sep)) {
				throw new Error(`Refusing zip symlink entry outside the extraction folder: ${entry.entryName}`);
			}
			fs.rmSync(linkPath, { force: true });
			fs.symlinkSync(entry.getData().toString('utf8'), linkPath);
		}
	}

	fs.mkdirSync(path.dirname(destDir), { recursive: true });
	fs.renameSync(partialDir, destDir);
}
