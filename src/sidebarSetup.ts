export const setupCommands = {
  install: "npm install -g @colbymchenry/codegraph",
  initialize: "codegraph init",
  status: "codegraph status",
} as const;

export type SetupCommand = keyof typeof setupCommands;

export function getSidebarSetupHtml(language: string): string {
  const ko = language.toLowerCase().startsWith("ko");
  const command = (key: SetupCommand, label: string) =>
    `<button type="button" data-setup-command="${key}"><span>${label}</span><code>${setupCommands[key]}</code></button>`;
  return `
    <div id="checkingIndex" class="sidebar" role="status">${ko ? "Codegraph 인덱스 확인 중…" : "Checking Codegraph index…"}</div>
    <section id="setupGuide" class="sidebar setup-guide" aria-labelledby="setupTitle" hidden>
      <h2 id="setupTitle">${ko ? "Codegraph 설정" : "Set up Codegraph"}</h2>
      <div id="setupNoFolder" hidden>
        <p>${ko ? "인덱싱할 프로젝트 폴더를 먼저 여세요." : "Open the project folder you want to index."}</p>
        <button class="primary" type="button" data-setup-action="openFolder">${ko ? "폴더 열기…" : "Open folder…"}</button>
      </div>
      <div id="setupWorkspace" hidden>
        <p id="setupMissing" hidden>${ko ? "이 워크스페이스에서 사용할 .codegraph 인덱스를 찾지 못했습니다." : "No initialized .codegraph index was found in this workspace."}</p>
        <div id="setupUnavailable" hidden>
          <p>${ko ? "인덱스 상태를 읽을 수 없습니다. 터미널에서 상태를 확인하세요. CLI가 다른 위치에 있다면 VS Code의 codegraph.cliPath 설정에 실행 경로를 지정하세요." : "The index status could not be read. Check it in the terminal. If the CLI is installed elsewhere, set its executable path in the VS Code setting codegraph.cliPath."}</p>
          <details><summary>${ko ? "오류 세부 정보" : "Error details"}</summary><pre id="setupError"></pre></details>
        </div>
        <p>${ko ? "버튼을 누르면 프로젝트 터미널에 명령이 입력됩니다. Enter로 실행하세요. npm을 찾을 수 없다면 같은 환경에 Node.js와 npm을 먼저 설치하세요." : "Choose a command, then press Enter in the project terminal. If npm is missing, install Node.js with npm in that environment first."}</p>
        <div class="setup-commands">
          ${command("install", ko ? "CLI가 없으면 npm으로 설치" : "Install with npm if the CLI is missing")}
          <div id="setupInit" hidden>${command("initialize", ko ? "프로젝트 인덱스 초기화" : "Initialize the project index")}</div>
          <div id="setupStatus" hidden>${command("status", ko ? "기존 인덱스 상태 확인" : "Check the existing index")}</div>
        </div>
        <button class="primary" type="button" data-setup-action="refresh">${ko ? "인덱스 다시 확인" : "Check index again"}</button>
      </div>
      <button class="empty-link" type="button" data-setup-action="openSetupGuide">${ko ? "공식 설치 가이드 열기" : "Open official installation guide"} ↗</button>
      <button class="empty-link" type="button" data-setup-action="copySetupPrompt">${ko ? "에이전트용 설정 프롬프트 복사" : "Copy setup prompt for an agent"}</button>
    </section>`;
}
