// 배포용 ZIP의 항목 이름을 Windows에서도 읽을 수 있게 고쳐 쓴다.
// macOS의 `zip`은 이름이 UTF-8이라는 표시를 남기지 않고, 분해형(NFD) 한글 이름도 그대로 담는다.
// `zip` 크레이트로 다시 쓰면 ASCII가 아닌 이름에 UTF-8 표시가 붙는다. 원본 파일은 건드리지 않는다.
use super::paths::decode_zip_entry_name;
use super::progress::build_zip_canceled_message;
use std::fs::File;
use std::io::{BufWriter, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use zip::{ZipArchive, ZipWriter};

const UNIX_FILE_TYPE_MASK: u32 = 0o170_000;
const UNIX_SYMLINK: u32 = 0o120_000;

const L_BASE: u32 = 0x1100;
const V_BASE: u32 = 0x1161;
const T_BASE: u32 = 0x11A7;
const S_BASE: u32 = 0xAC00;
const L_COUNT: u32 = 19;
const V_COUNT: u32 = 21;
const T_COUNT: u32 = 28;

// 앞 글자와 뒤 자모가 한 음절이 되면 그 음절을 돌려준다(유니코드의 한글 조합 규칙).
fn compose_pair(first: char, second: char) -> Option<char> {
    let (first, second) = (first as u32, second as u32);

    if (L_BASE..L_BASE + L_COUNT).contains(&first) && (V_BASE..V_BASE + V_COUNT).contains(&second) {
        let index = (first - L_BASE) * V_COUNT + (second - V_BASE);
        return char::from_u32(S_BASE + index * T_COUNT);
    }

    let is_open_syllable = (S_BASE..S_BASE + L_COUNT * V_COUNT * T_COUNT).contains(&first)
        && (first - S_BASE).is_multiple_of(T_COUNT);
    if is_open_syllable && (T_BASE + 1..T_BASE + T_COUNT).contains(&second) {
        return char::from_u32(first + (second - T_BASE));
    }

    None
}

// 분해된 한글 자모만 음절로 합친다. 다른 문자는 그대로 둔다.
fn compose_hangul(name: &str) -> String {
    let mut composed = String::with_capacity(name.len());

    for next in name.chars() {
        match composed
            .chars()
            .next_back()
            .and_then(|last| compose_pair(last, next))
        {
            Some(syllable) => {
                composed.pop();
                composed.push(syllable);
            }
            None => composed.push(next),
        }
    }

    composed
}

/// `source` ZIP을 이름만 바꿔 `destination`에 다시 쓴다. 압축된 데이터는 다시 압축하지 않는다.
pub(super) fn rewrite_with_portable_names(
    source: &Path,
    destination: &Path,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    let mut archive = ZipArchive::new(File::open(source).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let output = File::create_new(destination).map_err(|e| e.to_string())?;
    let mut writer = ZipWriter::new(BufWriter::new(output));

    for index in 0..archive.len() {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err(build_zip_canceled_message(&[], &[]));
        }

        let entry = archive.by_index_raw(index).map_err(|e| e.to_string())?;
        let name = compose_hangul(&decode_zip_entry_name(entry.name_raw(), entry.name()));
        // `options()`가 넣는 "일반 파일" 표시는 폴더에 겹쳐 쓰면 다른 종류가 되므로 권한 비트만 남긴다.
        let permissions = entry.unix_mode().map(|mode| mode & 0o777);
        let mut options = entry.options();
        if let Some(permissions) = permissions {
            options = options.unix_permissions(permissions);
        }
        let is_symlink = entry
            .unix_mode()
            .is_some_and(|mode| mode & UNIX_FILE_TYPE_MASK == UNIX_SYMLINK);

        // `options()`는 종류를 일반 파일로 바꾸므로 폴더와 링크는 따로 만든다.
        if name.ends_with('/') {
            writer
                .add_directory(name, options)
                .map_err(|e| e.to_string())?;
        } else if is_symlink {
            drop(entry);
            let mut target = String::new();
            archive
                .by_index(index)
                .map_err(|e| e.to_string())?
                .read_to_string(&mut target)
                .map_err(|e| e.to_string())?;
            writer
                .add_symlink(name, compose_hangul(&target), options)
                .map_err(|e| e.to_string())?;
        } else {
            writer
                .raw_copy_file_rename(entry, name)
                .map_err(|e| e.to_string())?;
        }
    }

    writer
        .finish()
        .map_err(|e| e.to_string())?
        .into_inner()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::compose_hangul;

    // "한글/자료.txt"를 자모로 풀어 쓴 것.
    const NFD_DIR: &str = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}";
    const NFD_FILE: &str = "\u{110C}\u{1161}\u{1105}\u{116D}.txt";

    #[test]
    fn composes_hangul_and_leaves_other_text_alone() {
        assert_eq!(compose_hangul(NFD_DIR), "한글");
        assert_eq!(compose_hangul(NFD_FILE), "자료.txt");
        assert_eq!(
            compose_hangul("이미 NFC e\u{301} ㄱㅏ"),
            "이미 NFC e\u{301} ㄱㅏ"
        );
    }

    #[cfg(unix)]
    #[test]
    fn rewrites_system_zip_output_with_utf8_nfc_names() {
        use super::rewrite_with_portable_names;
        use std::fs;
        use std::io::Read;
        use std::sync::atomic::AtomicBool;

        let tmp =
            std::env::temp_dir().join(format!("mycommander_portable_names_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let dir = tmp.join(NFD_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(NFD_FILE), "내용").unwrap();
        std::os::unix::fs::symlink(NFD_FILE, dir.join("link")).unwrap();
        let status = std::process::Command::new("zip")
            .current_dir(&tmp)
            .args(["-q", "-r", "-y", "in.zip", NFD_DIR])
            .status()
            .unwrap();
        assert!(status.success());

        rewrite_with_portable_names(
            &tmp.join("in.zip"),
            &tmp.join("out.zip"),
            &AtomicBool::new(false),
        )
        .unwrap();

        let mut zip = zip::ZipArchive::new(fs::File::open(tmp.join("out.zip")).unwrap()).unwrap();
        // UTF-8 표시가 없으면 크레이트가 이름을 CP437로 읽으므로 아래 이름으로는 찾을 수 없다.
        let mut content = String::new();
        zip.by_name("한글/자료.txt")
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        assert_eq!(content, "내용");
        let dir_mode = zip.by_name("한글/").unwrap().unix_mode().unwrap();
        assert_eq!(dir_mode & 0o170000, 0o040000);
        let mut link = zip.by_name("한글/link").unwrap();
        assert_eq!(link.unix_mode().unwrap() & 0o170000, 0o120000);
        let mut target = String::new();
        link.read_to_string(&mut target).unwrap();
        assert_eq!(target, "자료.txt");
        drop(link);
        let _ = fs::remove_dir_all(&tmp);
    }
}
