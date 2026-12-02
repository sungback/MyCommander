use std::fs;
use std::path::Path;

/// 스캔을 시작한 루트와 같은 볼륨(파일시스템)인지 판별한다.
/// 외장 디스크, 디스크 이미지, `/dev` 같은 다른 볼륨의 마운트 지점으로는 내려가지 않는다(`du -x`와 같은 기준).
/// Windows는 볼륨 경계가 reparse point로 드러나고 이미 따라가지 않으므로 항상 같은 볼륨으로 본다.
pub(super) struct VolumeBoundary {
    #[cfg(unix)]
    root_dev: u64,
}

impl VolumeBoundary {
    #[cfg(unix)]
    pub(super) fn new(root_metadata: &fs::Metadata) -> Self {
        use std::os::unix::fs::MetadataExt;

        Self {
            root_dev: root_metadata.dev(),
        }
    }

    #[cfg(not(unix))]
    pub(super) fn new(_root_metadata: &fs::Metadata) -> Self {
        Self {}
    }

    #[cfg(unix)]
    pub(super) fn contains(&self, metadata: &fs::Metadata) -> bool {
        use std::os::unix::fs::MetadataExt;

        metadata.dev() == self.root_dev
    }

    #[cfg(not(unix))]
    pub(super) fn contains(&self, _metadata: &fs::Metadata) -> bool {
        true
    }

    #[cfg(target_os = "macos")]
    pub(super) fn contains_dev(&self, dev: u64) -> bool {
        dev == self.root_dev
    }
}

/// macOS 데이터 볼륨이 firmlink로 다시 보이는 경로.
/// `/`와 장치 번호가 같아 `VolumeBoundary`로 걸러지지 않으므로, 하위로 내려가면
/// `/Users`·`/Applications` 등 데이터 볼륨 전체가 `/System` 합계에 더해지고 `/`에서는 두 번 집계된다.
#[cfg(target_os = "macos")]
const MACOS_DATA_VOLUME_MIRROR: &str = "/System/Volumes/Data";

/// 스캔 도중 만난 디렉터리가 데이터 볼륨의 firmlink 경로면 true. 스캔 루트 자체에는 적용하지 않는다.
#[cfg(target_os = "macos")]
pub(super) fn is_data_volume_mirror(path: &Path) -> bool {
    path == Path::new(MACOS_DATA_VOLUME_MIRROR)
}

#[cfg(not(target_os = "macos"))]
pub(super) fn is_data_volume_mirror(_path: &Path) -> bool {
    false
}

/// 스캔 루트가 네트워크 파일시스템이면 true. 내부 마운트는 `VolumeBoundary`가 막으므로 루트만 확인한다.
#[cfg(target_os = "macos")]
pub(super) fn is_network_filesystem(path: &Path) -> bool {
    filesystem_type_name(path).is_some_and(|name| is_network_filesystem_type(&name))
}

#[cfg(target_os = "windows")]
pub(super) fn is_network_filesystem(path: &Path) -> bool {
    is_windows_unc_path(&path.to_string_lossy())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(super) fn is_network_filesystem(_path: &Path) -> bool {
    false
}

#[cfg(target_os = "macos")]
pub(super) fn filesystem_type_name(path: &Path) -> Option<String> {
    use std::ffi::{CStr, CString};
    use std::os::unix::ffi::OsStrExt;

    let c_path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: c_path는 NUL로 끝나는 유효한 C 문자열이고, stats는 statfs 구조체 크기만큼 쓸 수 있는 메모리다.
    let result = unsafe { libc::statfs(c_path.as_ptr(), stats.as_mut_ptr()) };
    if result != 0 {
        return None;
    }

    // SAFETY: statfs가 0을 돌려주면 구조체 전체를 채운다. f_fstypename은 NUL로 끝나는 고정 길이 배열이다.
    let name = unsafe {
        let stats = stats.assume_init();
        CStr::from_ptr(stats.f_fstypename.as_ptr())
            .to_string_lossy()
            .into_owned()
    };
    Some(name)
}

#[cfg(target_os = "macos")]
pub(super) fn is_network_filesystem_type(name: &str) -> bool {
    matches!(name, "smbfs" | "nfs" | "afpfs" | "webdav" | "cifs" | "ftp")
}

#[cfg(target_os = "windows")]
pub(super) fn is_windows_unc_path(path: &str) -> bool {
    // \\server\share 또는 \\?\UNC\server\share. \\?\C:\ 같은 로컬 확장 경로는 제외한다.
    (path.starts_with("\\\\") && !path.starts_with("\\\\?\\")) || path.starts_with("\\\\?\\UNC\\")
}
