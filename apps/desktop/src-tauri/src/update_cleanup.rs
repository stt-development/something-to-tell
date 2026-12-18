//! Tauri leaves the Windows NSIS payload behind when the parent exits.
//! Remove only stale files with the exact generated names, never a directory tree.
use std::fs;
use std::path::Path;
use std::time::Duration;

fn installer_name(directory: &str) -> Option<String> {
    let (version, suffix) = directory
        .strip_prefix("Something To Tell Engine-")?
        .split_once("-updater-")?;
    let parsed = semver::Version::parse(version).ok()?;
    if !parsed.pre.is_empty()
        || !parsed.build.is_empty()
        || suffix.len() != 6
        || !suffix.bytes().all(|c| c.is_ascii_alphanumeric())
    {
        return None;
    }
    Some(format!("Something To Tell Engine-{version}-installer.exe"))
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Reject all reparse points, including junctions.
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

fn clean(root: &Path, age: Duration) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let Some(name) = installer_name(&entry.file_name().to_string_lossy()) else {
            continue;
        };
        let dir = entry.path();
        let Ok(meta) = dir.symlink_metadata() else {
            continue;
        };
        if linked(&meta) || !meta.is_dir() {
            continue;
        }
        let file = dir.join(name);
        let Ok(meta) = file.symlink_metadata() else {
            continue;
        };
        if !linked(&meta)
            && meta.is_file()
            && meta
                .modified()
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|elapsed| elapsed >= age)
            && fs::remove_file(file).is_ok()
        {
            let _ = fs::remove_dir(dir);
        }
    }
}

#[cfg(windows)]
pub fn schedule() {
    std::thread::spawn(|| clean(&std::env::temp_dir(), Duration::from_secs(86400)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_removes_old_owned_payloads() {
        let root = std::env::temp_dir().join(format!("stt-clean-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let name = "Something To Tell Engine-0.2.1-updater-A1b2c3";
        let dir = root.join(name);
        fs::create_dir(&dir).unwrap();
        let file = dir.join(installer_name(name).unwrap());
        fs::write(&file, b"fixture").unwrap();
        fs::write(dir.join("keep.txt"), b"keep").unwrap();
        clean(&root, Duration::from_secs(86400));
        assert!(file.exists());
        clean(&root, Duration::ZERO);
        assert!(!file.exists());
        assert!(dir.join("keep.txt").is_file());
        assert!(installer_name("Other-0.2.1-updater-A1b2c3").is_none());
        assert!(installer_name("Something To Tell Engine-0.2.1-updater-old").is_none());
        fs::remove_file(dir.join("keep.txt")).unwrap();
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
