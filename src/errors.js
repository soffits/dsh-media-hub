export const codedError = (code, message, fields = {}) => Object.assign(new Error(message), { code, ...fields })
