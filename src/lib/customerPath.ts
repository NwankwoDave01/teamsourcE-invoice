/** Where a customer's name leads: the sales account on Pro, or the invoicing page on Basic. */
export const customerPath = (id: string, pro: boolean) => pro ? `/app/crm/accounts/${id}` : `/app/customers/${id}`;
