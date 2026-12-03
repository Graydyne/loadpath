// electron-builder only loads hooks from inside the app folder; the check lives with the
// pipeline that stages the tools.
export { default } from "../../../packaging/electron/after-pack.mjs"
