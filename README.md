# ADO Team Explorer

ADO Team Explorer is a browser dashboard for teams that use Azure DevOps. Use it to prepare for standup, see what needs attention, plan sprints, and monitor pull requests, tests, and deployments. It connects directly to Azure DevOps; there is no app backend.

## Use the app

1. [Open ADO Team Explorer](https://havespacesuit.github.io/standup/) in Chrome or Edge 146+, or Firefox 148+. The app requires the [Sanitizer API](https://developer.mozilla.org/docs/Web/API/Sanitizer); Safari is not supported.
2. In Azure DevOps, go to **User settings > Personal access tokens**. Create a token with the [scopes below](#azure-devops-token-scopes), then paste it into the app's **Azure DevOps access** dialog. Your token is stored for the current browser session only.
3. Open **Settings > Teams**. Choose **Import team data** if a teammate shared a JSON export, or **Add team** and enter your organization, project, team, area path, iteration path, and repository. Use **Save team** to stage manual edits, then save Settings to apply the changes. Team profiles and preferences stay in your browser.
4. Start in **Inbox** to see what needs attention across teams, **My assignments** to prepare your own update, or **Development** to run a team standup. Open **Help** in the navigation rail for a quick guide to every page.

### Azure DevOps token scopes

For read-only use, grant **Build**, **Code**, **Graph**, **Project and Team**, **Release**, **Test Management**, and **Work Items** at **Read**.

- To edit or assign work items, grant **Work Items (Read & write)**.
- To publish, complete, or comment on a pull request, or queue expired PR validation, grant **Code (Read & write)**.

Your Azure DevOps account still needs permission to perform those actions, including permission to queue builds for PR validation.

## Develop locally

Use Node.js 22.12+ (or 24+) and pnpm 11. From a checkout of this repository, run:

```sh
pnpm install --frozen-lockfile
pnpm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`). To load real data, follow the same token and team setup as above.

```sh
pnpm run lint
pnpm run build
pnpm run preview
node --test --test-concurrency=1 tests/*.test.ts
```

The app uses React, TypeScript, Vite, and Material UI with StrataKit. Azure DevOps requests and query logic are in [`src/ado/`](src/ado/); pages and UI components are in [`src/features/standup/`](src/features/standup/). See the [StrataKit guidelines](.github/skills/stratakit-usage/SKILL.md) before changing the UI.
