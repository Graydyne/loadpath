import "../../src/styles.css"

// React says this, in development only, when a store selector returns a new object on every
// read; in the app it then renders forever ("Maximum update depth exceeded"). Fail at once.
const consoleError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("getSnapshot should be cached"))
    throw new Error(`A store selector returns a new value on every read: ${args[0]}`)
  consoleError(...args)
}
