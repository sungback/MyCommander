import { invoke } from "@tauri-apps/api/core";
import type { ZipArchivePreview, ZipEntrySelection } from "../../types/zipPreview";

export const archiveCommands = {
  extractZip: async (path: string): Promise<string> => {
    return await invoke<string>("extract_zip", { path });
  },

  extractZipEntries: async (
    path: string,
    targetDir: string,
    entries: ZipEntrySelection[]
  ): Promise<string> => {
    return await invoke<string>("extract_zip_entries", {
      path,
      target_dir: targetDir,
      entries,
    });
  },

  createZip: async (path: string): Promise<string> => {
    return await invoke<string>("create_zip", { path });
  },

  createZipFromPaths: async (
    paths: string[],
    targetDir: string,
    archiveName: string
  ): Promise<string> => {
    return await invoke<string>("create_zip_from_paths", {
      paths,
      target_dir: targetDir,
      archive_name: archiveName,
    });
  },

  cancelZipOperation: async (): Promise<void> => {
    await invoke("cancel_zip_operation");
  },

  previewZipArchive: async (path: string): Promise<ZipArchivePreview> => {
    return await invoke<ZipArchivePreview>("preview_zip_archive", { path });
  },
};
