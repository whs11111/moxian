interface ProjectFile {
  path: string
  name: string
}

interface Window {
  desktop: {
    open(): Promise<(ProjectFile & { content: string }) | null>
    save(content: string, path: string | null, saveAs: boolean): Promise<ProjectFile | null>
    confirmChanges(): Promise<'save' | 'discard' | 'cancel'>
    close(): void
    onCloseRequest(callback: () => void): void
  }
}
