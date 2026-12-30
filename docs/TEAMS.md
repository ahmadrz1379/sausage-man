# Sharing with a team

No server and no account: a collection lives in a folder, and you share the folder with Git or anything else that syncs files.

1. Right click a collection, **Sync to folder**, pick an empty folder in your repository.
2. Commit and push.
3. Teammates click **Import**, **Open folder**.

Each request is one `.req.json` file and each folder has a `_folder.json`. The app writes a file only when you change that request, and reads the folder again when you switch back to it. If you and a teammate changed the same request, the last save in the app wins, so pull before editing.

If a file has a merge conflict, the app stops writing to the folder until you fix it and choose **Reload from folder**.

## Secrets

Tokens, passwords and keys typed into auth fields, and headers, params and variables whose names look secret, are written empty. Each person fills in their own once. This is a guess by name: a secret in a URL, a body or a script is written as it is, so look at the diff before you push. Environments are never written.

Read scripts you pull, they run when you send the request.
