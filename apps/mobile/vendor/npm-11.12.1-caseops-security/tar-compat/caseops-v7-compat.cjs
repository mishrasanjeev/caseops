'use strict'
// CaseOps private compatibility entry for tar 8.0.5 inside npm 11.12.1.
// npm 11.12.1, pacote 21, node-gyp 12 and libnpmdiff 8 call the tar 7 stream
// forms of x/extract, t/list and c/create. tar 8 returns promises and web
// streams instead. This entry gives those callers the tar 7 shapes they use
// and passes every other export of the official tar 8.0.5 build through
// unchanged. All archive parsing, path checks and file system work are done
// by the unmodified tar 8.0.5 code in ./dist.
const { Writable, Readable, PassThrough } = require('node:stream')
const { EventEmitter } = require('node:events')
const tar = require('./dist/commonjs/server/index.min.js')

const hasFile = opt => opt != null && (opt.file != null || opt.f != null)
const refuseCallback = cb => {
  if (cb !== undefined) {
    throw new TypeError('TAR_V7_COMPAT_CALLBACK_UNSUPPORTED')
  }
}

// tar 7 `x(opt)` with no file: a writable stream. It emits 'end' when all
// the file system work is done, and 'error' when the extraction fails.
// stream.pipeline() resolves only after the extraction is done, because the
// final callback waits for it.
// tar 8 stops reading at the end of the archive. tar 7 read and ignored the
// rest of the data, so the source stream (and npm's integrity check on it)
// always ran to its end. The data after the archive is accepted and ignored
// here in the same way; 'end' still waits for the whole source.
class ExtractStream extends Writable {
  #input = new PassThrough()
  #done
  #settled = false
  #failed = false
  #waiting = null

  constructor (opt, files) {
    super()
    this.#done = tar.extract({ ...opt, input: this.#input }, files)
    this.#done.then(() => {
      this.#settled = true
      this.#release()
    }, error => {
      this.#settled = true
      this.#failed = true
      this.#input.destroy()
      this.#release()
      this.destroy(error)
    })
    this.once('finish', () => this.emit('end'))
  }

  #release () {
    const callback = this.#waiting
    this.#waiting = null
    callback?.()
  }

  _write (chunk, encoding, callback) {
    if (this.#settled || this.#input.destroyed || this.#input.writableEnded) {
      callback()
      return
    }
    if (this.#input.write(chunk)) {
      callback()
      return
    }
    this.#waiting = callback
    const resume = () => {
      this.#input.off('drain', resume)
      this.#input.off('close', resume)
      this.#release()
    }
    this.#input.on('drain', resume)
    this.#input.on('close', resume)
  }

  _final (callback) {
    if (!this.#input.destroyed && !this.#input.writableEnded) {
      this.#input.end()
    }
    this.#done.then(() => callback(), error => {
      if (!this.#failed) {
        callback(error)
      }
    })
  }
}

// tar 7 `t(opt)` with no file processes the data that `end()` is given
// synchronously, so callers read their results right after `end()`.
// Each entry keeps the tar 7 fields that the callers read, and `concat()`.
class ListStream extends EventEmitter {
  #opt
  #files
  #chunks = []
  writable = true

  constructor (opt, files) {
    super()
    this.#opt = opt
    this.#files = files
  }

  write (chunk) {
    this.#chunks.push(Buffer.from(chunk))
    return true
  }

  end (chunk) {
    if (chunk != null) {
      this.write(chunk)
    }
    this.writable = false
    const { filter, onentry, onReadEntry, onEntry, ...rest } = this.#opt
    const callback = onEntry ?? onReadEntry ?? onentry
    // tar 7 `entry.concat()` resolves with the body. A tar 7 filter may call
    // it before it accepts the entry; tar 8 gives the body only when it
    // delivers the accepted entry, so the promise settles then.
    const pending = new Map()
    const concatLater = entry => {
      Object.defineProperty(entry, 'concat', {
        configurable: true,
        value: () => {
          if (!pending.has(entry)) {
            let settle
            const promise = new Promise((resolve, reject) => { settle = { resolve, reject } })
            pending.set(entry, { promise, ...settle })
          }
          return pending.get(entry).promise
        },
      })
      return entry
    }
    const deliver = entry => {
      const body = Buffer.from(entry.bytes())
      pending.get(entry)?.resolve(body)
      pending.delete(entry)
      Object.defineProperty(entry, 'concat', { configurable: true, value: () => Promise.resolve(body) })
      return entry
    }
    try {
      tar.listSync({
        ...rest,
        input: Buffer.concat(this.#chunks),
        ...(filter ? { filter: (path, entry) => filter(path, concatLater(entry)) } : {}),
        onEntry: entry => {
          deliver(entry)
          if (callback) {
            callback(entry)
          }
        },
      }, this.#files)
      for (const { reject } of pending.values()) {
        reject(new Error('TAR_V7_COMPAT_ENTRY_NOT_DELIVERED'))
      }
    } catch (error) {
      if (this.listenerCount('error') === 0) {
        throw error
      }
      this.emit('error', error)
      return this
    }
    this.emit('finish')
    this.emit('end')
    this.emit('close')
    return this
  }
}

const concat = stream => new Promise((resolve, reject) => {
  const chunks = []
  stream.on('data', chunk => chunks.push(Buffer.from(chunk)))
  stream.once('error', reject)
  stream.once('end', () => resolve(Buffer.concat(chunks)))
})

const extract = (opt = {}, files, cb) => {
  refuseCallback(cb)
  return hasFile(opt) ? tar.extract(opt, files) : new ExtractStream(opt, files)
}

const list = (opt = {}, files, cb) => {
  refuseCallback(cb)
  return hasFile(opt) ? tar.list(opt, files) : new ListStream(opt, files)
}

const create = (opt = {}, files, cb) => {
  refuseCallback(cb)
  if (hasFile(opt)) {
    return tar.create(opt, files)
  }
  const stream = Readable.fromWeb(tar.create(opt, files))
  stream.concat = () => concat(stream)
  return stream
}

module.exports = {
  ...tar,
  extract,
  x: extract,
  list,
  t: list,
  create,
  c: create,
}
