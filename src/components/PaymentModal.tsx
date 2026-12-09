import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPaymentSuccess: () => void;
}

const PaymentModal: React.FC<PaymentModalProps> = ({ isOpen, onClose, onPaymentSuccess }) => {
  const { checkAccess } = useAuth();
  const [showCheckout, setShowCheckout] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!showCheckout || !paymentId) return;

    let stopped = false;
    const poll = async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) return;
      const response = await fetch(`${ZETUPAY_API_BASE}/api/zetupay/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ paymentId }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Could not check payment status');
        return;
      }
      if (data?.status === 'completed') {
        stopped = true;
        await checkAccess();
        onPaymentSuccess();
        onClose();
      } else if (['failed', 'cancelled', 'expired'].includes(data?.status)) {
        stopped = true;
        setError(`Payment ${data.status}. Please try again.`);
      }
    };

    void poll();
    const interval = window.setInterval(() => {
      if (!stopped) void poll();
    }, 5000);

    return () => window.clearInterval(interval);
  }, [showCheckout, paymentId, checkAccess, onPaymentSuccess, onClose]);

  const startPayment = async () => {
    setLoading(true);
    setError('');
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again');
      const response = await fetch(`${ZETUPAY_API_BASE}/api/zetupay/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ phoneNumber }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Could not start payment');

      setPaymentId(data.paymentId);
      setCheckoutUrl(data.checkoutUrl || '');
      setShowCheckout(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start payment');
    } finally {
      setLoading(false);
    }
  };

  const ZETUPAY_API_BASE = (import.meta.env.VITE_ZETUPAY_API_URL || 'https://rongo-past-papers-archive.onrender.com').replace(/\/+$/, '');

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={showCheckout ? 'w-[95vw] max-w-2xl h-[82vh] p-0' : 'w-[95vw] max-w-md'}>
        <DialogHeader className={showCheckout ? 'sr-only' : 'px-6 pt-6'}>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <CreditCard className="h-5 w-5" />
            Complete Payment - KSH 20
          </DialogTitle>
          <DialogDescription>
            Pay securely with ZetuPay. A payment prompt will be sent to your phone.
          </DialogDescription>
        </DialogHeader>

        {!showCheckout ? (
          <div className="px-6 pb-6 space-y-4">
            <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
              <strong>KSH 20</strong> for 4 months of protected in-platform access.
            </div>
            <Input
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
              placeholder="M-Pesa number, e.g. 0712345678"
              inputMode="tel"
            />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
              <Button type="button" onClick={startPayment} disabled={loading} className="flex-1">
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-2 h-4 w-4" />}
                {loading ? 'Starting...' : 'Pay with ZetuPay'}
              </Button>
            </div>
          </div>
        ) : checkoutUrl ? (
          <iframe
            src={checkoutUrl}
            title="ZetuPay secure checkout"
            className="w-full h-full border-0 rounded-lg"
            allow="payment; clipboard-write"
          />
        ) : (
          <div className="flex h-full items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default PaymentModal;
