'use strict';

const XeroClient = require('../../XeroClient');

module.exports = {

    async receive(context) {

        const { tenantId, ContactID } = context.messages.in.content;
        if (!tenantId?.trim()) {
            throw new context.CancelError('Tenant ID is required.');
        }
        if (!ContactID?.trim()) {
            throw new context.CancelError('Contact ID is required.');
        }

        const xc = new XeroClient(context, tenantId.trim());
        const { Contacts } = await xc.request('GET', `/api.xro/2.0/Contacts/${encodeURIComponent(ContactID.trim())}`);
        const contact = Contacts?.[0];
        if (!contact) {
            throw new context.CancelError('Contact not found in Xero.');
        }

        return context.sendJson(contact, 'out');
    }
};
