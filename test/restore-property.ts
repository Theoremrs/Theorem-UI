/** Restore the original descriptor or reveal the inherited property again. */
export function saveProperty(target: object, key: PropertyKey) {
  const descriptor = Object.getOwnPropertyDescriptor(target, key)
  return () => {
    if (descriptor) Object.defineProperty(target, key, descriptor)
    else Reflect.deleteProperty(target, key)
  }
}

// happy-dom binds these methods on first read. Its Storage proxy hides their
// descriptors and rejects deletion, so save and restore the exact bound method.
export function replaceStorageMethod<T extends 'setItem' | 'removeItem'>(
  storage: Storage,
  key: T,
  value: Storage[T],
) {
  const original = storage[key]
  function install(method: Storage[T]) {
    Object.defineProperty(storage, key, {
      configurable: true,
      writable: true,
      value: method,
    })
  }
  install(value)
  return () => install(original)
}
