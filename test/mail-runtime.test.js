const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// Exercise the configured Functions entry point with all SMTP, Firebase and
// Storage calls replaced. These tests cannot contact a mailbox or create a lead.
const submissionId = 'mailtest1234567890';
const customer = {
    name: 'Mail Test', company: 'Example Solar', email: 'customer@example.com',
    phone: '618-555-0100', siteLocation: 'Waterloo, Illinois', acreage: '25',
    service: 'Commercial Mowing', schedule: 'Spring 2027',
    message: 'Facility type: Community solar\nCustomer notes:\nPlease review our site.'
};

function runtime({ submission = customer, files = {}, smtpFails = false } = {}) {
    const sent = [];
    const transports = [];
    const updates = [];
    const nodemailer = {
        createTransport(options) {
            transports.push(options);
            return { async sendMail(message) {
                if (smtpFails) throw new Error('Simulated SMTP rejection');
                sent.push(message);
                return { messageId: 'local-only', accepted: [message.to] };
            } };
        }
    };
    const admin = {
        initializeApp() {},
        auth() { return { async verifyIdToken(token) {
            if (token !== 'test-admin') throw new Error('Invalid test token');
            return { email: 'aaronreifschneider@outlook.com', uid: 'test-admin' };
        } }; },
        database() { return { ref(recordPath) {
            assert.equal(recordPath, `/contact_submissions/${submissionId}`);
            return { async once() {
                return { exists: () => Boolean(submission), val: () => submission,
                    ref: { async update(value) { updates.push(value); } } };
            } };
        } }; },
        storage() { return { bucket() { return { file(filePath) {
            return {
                async getMetadata() {
                    if (!files[filePath]) throw new Error('Simulated missing file');
                    return [{ size: files[filePath].length, contentType: 'application/pdf' }];
                },
                async download() { return [files[filePath]]; }
            };
        } }; } }; }
    };
    const cache = new Map();
    const mocks = {
        nodemailer, 'firebase-admin': admin,
        'firebase-functions/v2/https': { onRequest: (_, handler) => handler },
        'firebase-functions/v2/database': { onValueCreated: (_, handler) => handler },
        './ai-outreach': { AiOutreachError: class extends Error {} },
        './business-api': { createBusinessApiHandler: () => () => {} },
        'node:crypto': require('node:crypto')
    };
    function load(filename) {
        if (cache.has(filename)) return cache.get(filename).exports;
        const module = { exports: {} };
        cache.set(filename, module);
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
            module, exports: module.exports,
            require(name) {
                if (Object.hasOwn(mocks, name)) return mocks[name];
                if (name === './index.js') return load(path.join(path.dirname(filename), name));
                throw new Error(`Unmocked dependency: ${name}`);
            },
            process: { env: { NAMECHEAP_PASSWORD: 'local-test-placeholder' } },
            console: { info() {}, warn() {}, error() {} }
        }, { filename });
        return module.exports;
    }
    const functionsDir = path.resolve(__dirname, '../functions');
    const { main } = JSON.parse(fs.readFileSync(path.join(functionsDir, 'package.json')));
    return {
        handlers: load(path.join(functionsDir, main)), sent, transports, updates,
        notify() {
            return this.handlers.sendEmailOnNewContactSubmission({
                data: { val: () => submission }, params: { submissionId }
            });
        },
        async reply({ subject = 'Thank you for your inquiry', token = 'test-admin',
            origin = 'https://agrisolarllc.com' } = {}) {
            const headers = { origin, authorization: token ? `Bearer ${token}` : '' };
            const req = {
                method: 'POST', get: (name) => headers[name.toLowerCase()] || '',
                body: { submissionId, subject, message: 'We will review your site.' }
            };
            const res = {
                statusCode: 200, set() { return this; },
                status(code) { this.statusCode = code; return this; },
                json(body) { this.body = body; return this; }, send() { return this; }
            };
            await this.handlers.sendReply(req, res);
            return res;
        }
    };
}

test('website leads retain current Namecheap sender, destinations and customer Reply-To', async () => {
    const app = runtime();
    await app.notify();
    const transport = app.transports[0];
    assert.equal(transport.host, 'server265.web-hosting.com');
    assert.equal(transport.port, 465);
    assert.equal(transport.secure, true);
    assert.equal(transport.auth.user, 'info@agrisolarllc.com');
    assert.equal(transport.auth.pass, 'local-test-placeholder');
    const mail = app.sent[0];
    assert.equal(mail.from, 'AgriSolar LLC <info@agrisolarllc.com>');
    assert.deepEqual(Array.from(mail.to), [
        'aaron@agrisolarllc.com', 'info@agrisolarllc.com', 'aaronreifschneider@outlook.com'
    ]);
    assert.equal(mail.replyTo, customer.email);
    assert.match(mail.text, /Please review our site\./);
    assert.match(mail.html, /READY FOR REVIEW/);
});

test('admin reply stays addressed to the customer even with a quote-notification subject', async () => {
    const app = runtime();
    const subject = 'New quote request: Commercial Mowing';
    const response = await app.reply({ subject });
    assert.equal(response.statusCode, 200);
    assert.equal(app.sent[0].to, customer.email);
    assert.equal(app.sent[0].subject, subject);
    assert.equal(app.sent[0].text, 'We will review your site.');
    assert.equal(app.sent[0].replyTo, 'info@agrisolarllc.com');
    assert.equal(app.sent[0].from, 'AgriSolar LLC <info@agrisolarllc.com>');
    assert.equal(app.updates[0].replied, true);
});

test('lead summary retains attachment names and warns when a file could not be attached', async () => {
    const contents = Buffer.from('%PDF-local-test');
    const attachments = [
        { name: 'site & plan.pdf', path: `quote-attachments/${submissionId}/attachment0001`,
            size: contents.length, contentType: 'application/pdf' },
        { name: 'missing-plan.pdf', path: `quote-attachments/${submissionId}/attachment0002`,
            size: 100, contentType: 'application/pdf' }
    ];
    const app = runtime({ submission: { ...customer, attachments },
        files: { [attachments[0].path]: contents } });
    await app.notify();
    const mail = app.sent[0];
    assert.equal(mail.attachments.length, 1);
    assert.equal(mail.attachments[0].filename, 'site & plan.pdf');
    assert.equal(mail.attachments[0].content, contents);
    assert.match(mail.text, /site & plan\.pdf/);
    assert.match(mail.text, /missing-plan\.pdf/);
    assert.match(mail.text, /1 attachment\(s\) could not be included/);
    assert.match(mail.html, /site &amp; plan\.pdf/);
    assert.match(mail.html, /1 attachment\(s\) could not be included/);
});

test('a rejected SMTP send does not mark the request replied', async () => {
    const app = runtime({ smtpFails: true });
    assert.equal((await app.reply()).statusCode, 500);
    assert.equal(app.updates.length, 0);
    assert.equal(app.sent.length, 0);
});

test('unauthenticated and disallowed-origin requests cannot send replies', async () => {
    const app = runtime();
    assert.equal((await app.reply({ token: '' })).statusCode, 401);
    assert.equal((await app.reply({ origin: 'https://example.com' })).statusCode, 403);
    assert.equal(app.transports.length, 0);
});
